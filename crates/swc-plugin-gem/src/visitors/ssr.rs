//! SSR support
//!
//! In both builds, give each top-level `const x = createStore(...)` a stable key.
//! The resulting `createStore(..., "{fileHash}_x")` synchronizes values across server and client.
//! As in HMR, only direct calls qualify. Preserve explicit second arguments.
//! Apply the same key to `createTheme`, `createScopedTheme`, and `createDecoratorTheme` as a CSS variable suffix.
//!
//! Transform classes marked with `@server()`, `@lazy()`, or `@client()`.
//! Import `GemServerElement` and `defineLazy` from the modules providing `server` and `lazy`, respectively.
//!
//! - `@server()` replaces the client module with a `GemServerElement` subclass retaining only `@customElement`.
//!   This keeps server code and side-effect imports out of the client bundle.
//! - `@lazy()` replaces the client module with `defineLazy(tag, () => import('./self?gem-lazy'), options)`.
//!   The decorator options must be literals, such as `{ on: 'visible' }`.
//!   The `?gem-lazy` module (`LazyChunk`) contains the original element and bypasses this transform.
//! - `@client()` emits an empty server module so browser-only code never runs on the server.
//!
//! These decorators are mutually exclusive and require a class registered with `@customElement`.
//! Each replaces the entire module, which must contain no other exports or elements.

use std::path::Path;

use serde::Deserialize;
use swc_common::{errors::HANDLER, Span, Spanned, SyntaxContext, DUMMY_SP};
use swc_core::{
    atoms::Atom,
    ecma::visit::{noop_visit_mut_type, VisitMut},
    quote,
};
use swc_ecma_ast::{
    Class, ClassDecl, Decl, DefaultDecl, ExportDecl, ExportDefaultDecl, Expr, Ident, ImportDecl,
    ImportNamedSpecifier, ImportSpecifier, Lit, ModuleDecl, ModuleExportName, ModuleItem, Pat,
    Prop, PropName, PropOrSpread, Stmt, Str, VarDecl,
};

use super::hash_string;

#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum SsrTarget {
    Server,
    Client,
    /// The actual code of the delayed view element in client-side build is injected via the `?gem-lazy` module, set by `unplugin-gem`.
    LazyChunk,
    /// Unknown if client-side or server-side build. Only add key, do not rewrite elements
    Unknown,
}

/// `true` is equivalent to `"unknown"`
#[derive(Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(untagged)]
pub enum SsrConfig {
    #[default]
    Disabled,
    Enabled(bool),
    Target(SsrTarget),
}

impl SsrConfig {
    pub fn target(&self) -> Option<SsrTarget> {
        match self {
            SsrConfig::Disabled | SsrConfig::Enabled(false) => None,
            SsrConfig::Enabled(true) => Some(SsrTarget::Unknown),
            SsrConfig::Target(target) => Some(*target),
        }
    }
}

static SERVER_ELEMENT: &str = "_GemServerElement";
/// Element class decorator, also the imported name
static ELEMENT_KINDS: [&str; 3] = ["server", "lazy", "client"];
static DEFINE_LAZY: &str = "_defineLazy";
/// The second parameter is a function for the key.
static KEYED_FNS: [&str; 4] = [
    "createStore",
    "createTheme",
    "createScopedTheme",
    "createDecoratorTheme",
];

struct TransformVisitor {
    filename: String,
    target: SsrTarget,
}

fn get_call_name(expr: &Expr) -> Option<&Atom> {
    expr.as_call()?
        .callee
        .as_expr()?
        .as_ident()
        .map(|ident| &ident.sym)
}

fn emit_error(span: Span, msg: &str) {
    HANDLER.with(|handler| handler.struct_span_err(span, msg).emit());
}

static LAZY_ON: [&str; 3] = ["interaction", "load", "visible"];

/// The parameters of `@lazy()` must be literal values known to the rewritten module. Thus, only literals like `{ on: 'visible' }` are valid. Any invalid input will throw an error.
fn get_lazy_options(expr: &Expr) -> Result<Option<Expr>, ()> {
    let Some(arg) = expr.as_call().and_then(|call| call.args.first()) else {
        return Ok(None);
    };
    let valid = arg.spread.is_none()
        && arg.expr.as_object().is_some_and(|obj| {
            obj.props.iter().all(|prop| {
                let PropOrSpread::Prop(prop) = prop else {
                    return false;
                };
                let Prop::KeyValue(kv) = &**prop else {
                    return false;
                };
                let is_on = match &kv.key {
                    PropName::Ident(key) => &*key.sym == "on",
                    PropName::Str(key) => key.value.as_str() == Some("on"),
                    _ => false,
                };
                is_on
                    && matches!(&*kv.value, Expr::Lit(Lit::Str(value))
                        if value.value.as_str().is_some_and(|v| LAZY_ON.contains(&v)))
            })
        });
    if valid {
        return Ok(Some((*arg.expr).clone()));
    }
    emit_error(
        arg.expr.span(),
        "the options of `@lazy()` must be a literal, e.g. `{ on: 'visible' }`, `on` is one of `interaction`, `load` and `visible`",
    );
    Err(())
}

fn get_tag(expr: &Expr) -> Option<String> {
    let arg = expr.as_call()?.args.first()?;
    let Expr::Lit(Lit::Str(value)) = &*arg.expr else {
        return None;
    };
    value.value.as_str().map(String::from)
}

fn get_class(item: &mut ModuleItem) -> Option<&mut Class> {
    match item {
        ModuleItem::Stmt(Stmt::Decl(Decl::Class(ClassDecl { class, .. })))
        | ModuleItem::ModuleDecl(ModuleDecl::ExportDecl(ExportDecl {
            decl: Decl::Class(ClassDecl { class, .. }),
            ..
        })) => Some(class),
        ModuleItem::ModuleDecl(ModuleDecl::ExportDefaultDecl(ExportDefaultDecl {
            decl: DefaultDecl::Class(class_expr),
            ..
        })) => Some(&mut class_expr.class),
        _ => None,
    }
}

fn named_import(local: &str, imported: &str, src: &str) -> ModuleItem {
    ModuleItem::ModuleDecl(ModuleDecl::Import(ImportDecl {
        specifiers: vec![ImportSpecifier::Named(ImportNamedSpecifier {
            local: Ident::new(local.into(), DUMMY_SP, SyntaxContext::empty()),
            span: DUMMY_SP,
            imported: (local != imported).then(|| {
                ModuleExportName::Ident(Ident::new(
                    imported.into(),
                    DUMMY_SP,
                    SyntaxContext::empty(),
                ))
            }),
            is_type_only: false,
        })],
        src: Box::new(Str::from(src)),
        span: DUMMY_SP,
        type_only: false,
        with: None,
        phase: Default::default(),
    }))
}

fn is_value_export(item: &ModuleItem) -> bool {
    match item {
        ModuleItem::ModuleDecl(ModuleDecl::ExportDecl(ExportDecl { decl, .. })) => {
            !matches!(decl, Decl::TsInterface(_) | Decl::TsTypeAlias(_))
        }
        ModuleItem::ModuleDecl(ModuleDecl::ExportNamed(named)) => !named.type_only,
        ModuleItem::ModuleDecl(
            ModuleDecl::ExportDefaultDecl(_)
            | ModuleDecl::ExportDefaultExpr(_)
            | ModuleDecl::ExportAll(_),
        ) => true,
        _ => false,
    }
}

fn is_element(item: &ModuleItem) -> bool {
    let mut item = item.clone();
    get_class(&mut item).is_some_and(|class| {
        class.decorators.iter().any(|decorator| {
            get_call_name(&decorator.expr).is_some_and(|name| &**name == "customElement")
        })
    })
}

/// Import the local name and module of `name`
fn find_import(items: &[ModuleItem], name: &str) -> Option<(Atom, String)> {
    items.iter().find_map(|item| {
        let import = item.as_module_decl()?.as_import()?;
        import.specifiers.iter().find_map(|specifier| {
            let ImportSpecifier::Named(named) = specifier else {
                return None;
            };
            let imported = match &named.imported {
                Some(ModuleExportName::Ident(ident)) => &ident.sym,
                Some(_) => return None,
                None => &named.local.sym,
            };
            (&**imported == name).then(|| {
                (
                    named.local.sym.clone(),
                    import.src.value.as_str().unwrap_or_default().to_string(),
                )
            })
        })
    })
}

impl TransformVisitor {
    fn add_key(&self, var: &mut VarDecl) {
        for decl in var.decls.iter_mut() {
            let (Pat::Ident(name), Some(init)) = (&decl.name, &mut decl.init) else {
                continue;
            };
            let Some(call) = init.as_mut_call() else {
                continue;
            };
            let is_keyed = call
                .callee
                .as_expr()
                .and_then(|callee| callee.as_ident())
                .is_some_and(|ident| KEYED_FNS.contains(&&*ident.sym));
            if !is_keyed || call.args.len() != 1 {
                continue;
            }
            let key = format!("{:x}_{}", hash_string(&self.filename), name.id.sym);
            call.args.push(Expr::Lit(Lit::Str(key.into())).into());
        }
    }

    /// Check and rewrite the class of elements annotated with `@server()`, `@lazy()`, and `@client()`, return `true` when the module is entirely replaced.
    fn rewrite_elements(&self, items: &mut Vec<ModuleItem>) -> bool {
        let imports: Vec<_> = ELEMENT_KINDS
            .iter()
            .filter_map(|kind| find_import(items, kind).map(|import| (*kind, import)))
            .collect();
        if imports.is_empty() {
            return false;
        }
        // Replace elements of the entire module: type, position, `@customElement`, and element class decorator
        let mut module_element = None;
        for (index, item) in items.iter_mut().enumerate() {
            let Some(class) = get_class(item) else {
                continue;
            };
            let decorators: Vec<_> = class
                .decorators
                .iter()
                .filter_map(|decorator| {
                    let name = get_call_name(&decorator.expr)?;
                    imports
                        .iter()
                        .find(|(_, (local, _))| local == name)
                        .map(|(kind, _)| (*kind, (*decorator.expr).clone()))
                })
                .collect();
            let Some((kind, decorator)) = decorators.first().cloned() else {
                continue;
            };
            if let Some((other, other_decorator)) = decorators.get(1) {
                emit_error(
                    other_decorator.span(),
                    &format!("`@{kind}()` and `@{other}()` can not be used on the same element"),
                );
                return false;
            }
            let Some(define) = class
                .decorators
                .iter()
                .find(|decorator| {
                    get_call_name(&decorator.expr).is_some_and(|name| &**name == "customElement")
                })
                .cloned()
            else {
                emit_error(
                    decorator.span(),
                    &format!(
                        "`@{kind}()` can only be used on the element class with `@customElement`"
                    ),
                );
                return false;
            };
            module_element = Some((kind, index, define, decorator));
        }

        let Some((kind, element_index, define, decorator)) = module_element else {
            return false;
        };

        // The module will be completely replaced. Other exports and elements will be lost.
        if let Some(other) = items.iter().enumerate().find(|(index, item)| {
            *index != element_index && (is_value_export(item) || is_element(item))
        }) {
            emit_error(
                other.1.span(),
                &format!(
                    "a module with `@{kind}()` element can not have other exports or elements"
                ),
            );
            return false;
        }

        if kind == "client" {
            if self.target != SsrTarget::Server {
                return false;
            }
            items.clear();
            return true;
        }

        let options = if kind == "lazy" {
            let Ok(options) = get_lazy_options(&decorator) else {
                return false;
            };
            options
        } else {
            None
        };
        let Some(tag) = get_tag(&define.expr) else {
            emit_error(
                define.expr.span(),
                &format!("the tag of `@{kind}()` element must be a string literal"),
            );
            return false;
        };
        if self.target != SsrTarget::Client {
            return false;
        }

        if kind == "server" {
            let (custom_local, custom_src) = find_import(items, "customElement")
                .unwrap_or_else(|| ("customElement".into(), "@mantou/gem".into()));
            let (_, (_, server_src)) = imports.iter().find(|(k, _)| *k == "server").unwrap();
            let mut element_item = items.swap_remove(element_index);
            if let Some(class) = get_class(&mut element_item) {
                class.decorators = vec![define];
                class.body = vec![];
                class.implements = vec![];
                class.super_type_params = None;
                class.super_class = Some(Box::new(Expr::Ident(Ident::new(
                    SERVER_ELEMENT.into(),
                    DUMMY_SP,
                    SyntaxContext::empty(),
                ))));
            }
            *items = vec![
                named_import(SERVER_ELEMENT, "GemServerElement", server_src),
                named_import(&custom_local, "customElement", &custom_src),
                element_item,
            ];
            return true;
        }
        let Some(file_name) = Path::new(&self.filename)
            .file_name()
            .and_then(|name| name.to_str())
        else {
            return false;
        };
        let (_, (_, src)) = imports.iter().find(|(kind, _)| *kind == "lazy").unwrap();
        let define = Ident::new(DEFINE_LAZY.into(), DUMMY_SP, SyntaxContext::empty());
        let tag = Expr::Lit(Lit::Str(tag.into()));
        let path = Expr::Lit(Lit::Str(format!("./{file_name}?gem-lazy").into()));
        *items = vec![
            named_import(DEFINE_LAZY, "defineLazy", src),
            match options {
                Some(options) => quote!(
                    "$define($tag, () => import($path), $options);" as ModuleItem,
                    define: Ident = define,
                    tag: Expr = tag,
                    path: Expr = path,
                    options: Expr = options,
                ),
                None => quote!(
                    "$define($tag, () => import($path));" as ModuleItem,
                    define: Ident = define,
                    tag: Expr = tag,
                    path: Expr = path,
                ),
            },
        ];
        true
    }
}

impl VisitMut for TransformVisitor {
    noop_visit_mut_type!();

    fn visit_mut_module_items(&mut self, items: &mut Vec<ModuleItem>) {
        if self.target != SsrTarget::Unknown && self.rewrite_elements(items) {
            return;
        }
        for item in items.iter_mut() {
            let var = match item {
                ModuleItem::Stmt(Stmt::Decl(Decl::Var(var))) => var,
                ModuleItem::ModuleDecl(ModuleDecl::ExportDecl(ExportDecl {
                    decl: Decl::Var(var),
                    ..
                })) => var,
                _ => continue,
            };
            self.add_key(var);
        }
    }
}

pub fn ssr_transform(filename: Option<String>, target: SsrTarget) -> impl VisitMut {
    TransformVisitor {
        filename: filename.unwrap_or_default(),
        target,
    }
}
