//! Compile-time support for Gem HMR. See `@mantou/gem/helper/hmr` for the runtime.
//!
//! # Design
//!
//! Three constraints prevent replacing a custom element class directly.
//!
//! - Each tag can be registered only once with `customElements.define`.
//!   Existing and future instances use the original class.
//! - Private names belong to a single class evaluation. New methods cannot read an old instance's `#x`.
//! - Arrow fields bind to the instance during construction. Decorators such as `@effect` and
//!   `@template` capture function references then, so replacing prototype methods has no effect.
//!
//! The runtime uses each newly evaluated class to patch the registered class in place,
//! preserving existing instances and their state. This transform prepares members for patching
//! and flags changes that require a page reload.
//!
//! # Compile-time transforms
//!
//! - Rewrite `#x` as `_private_{key}_x` and `#x in obj` as
//!   `"_private_{key}_x" in obj`. The key is the tag name with hyphens replaced by underscores.
//!   Classes without `@customElement` use a hash of the file name and class index.
//! - Split methods, accessors, arrow fields, and constructors (including static and private members)
//!   into a stable proxy and a replaceable implementation. Move the body into a shadow method named
//!   `_hmr_{public|private}_{key}_{name}[_get|_set]`.
//!   Each call looks up `this._hmr_xxx(...)` dynamically. Replacing the shadow method updates
//!   bound arrow fields and references captured by decorators too. Keep generator and async
//!   modifiers on the shadow method and return its result directly from the proxy.
//!   Constructor proxies call `super()` without arguments before invoking the shadow method.
//! - Record each member as `[name, kind, isStatic, shadow?]` in the static field `_defined_fields_`.
//!   The runtime uses this metadata to add and remove members.
//!   - For non-function fields, infer the kind from the first identifier decorator, such as
//!     `attribute`, `property`, `state`, `part`, or `slot`. Fall back to `other`.
//!   - Record the shadow method name for functions. Use `method` for undecorated methods and
//!     accessors, `fn` for arrow fields, and `other` for decorated functions that require construction.
//!     Constructors use `ctor`.
//! - Append `_hmrRegisterClass(key)` as the innermost decorator so it runs first.
//!   It finds the registered class by key and applies the patch.
//! - Rewrite top-level `const x = createStore(...)` as
//!   `_hmrKeep("{fileHash}_x", () => createStore(...))`. Reuse the store across module evaluations
//!   to preserve subscriptions and state. Rspack compiles `import.meta.webpackHot.data` to
//!   `undefined`, so the store cannot live in `hot.data`.
//! - Accept updates for modules with patchable elements. When a reload is required,
//!   call `module.hot.decline()` in webpack. Vite ignores `import.meta.hot.decline()`,
//!   so an importer might accept the update silently. Mark the first evaluation in `hot.data`
//!   and call `location.reload()` on subsequent evaluations. For modules without elements
//!   or reload requirements, let the host propagate updates to importers.
//!
//! The memo transform lifts dependency functions from `@effect` and `@memo` into static
//! `_dep_fn_N` methods. Their shadow methods allow hot updates to dependencies.
//!
//! # Runtime behavior
//!
//! Compare `_defined_fields_` and metadata across versions. Replace all shadow methods so
//! they reference the new module, copy proxies for new methods, and install prototype getters
//! that create arrow proxies on demand. Replay field decorators to add or remove fields,
//! synchronize metadata, and rerender existing instances. The decorator returns a `Proxy`
//! so `new MyElement()` still constructs the registered class. Reusing template strings
//! by content preserves the DOM for unchanged templates.
//!
//! # When to reload
//!
//! At compile time, set `need_reload` for the whole module in the following cases.
//!
//! - `@connectStore` references a local variable other than a preserved `createStore` result.
//! - The module uses `new.target` or passes arguments to `super(...)`.
//! - A constructor declares TypeScript parameter properties or returns a value.
//! - A class lacks both `@customElement` and a file name, so no stable key is available.
//!
//! At runtime, reload when constructors or `other` instance members are added or removed,
//! when `mode`, `penetrable`, or `noBlocking` changes, or when a connected store changes identity.
//!
//! # Limitations
//!
//! - Once a class requires a reload, stop transforming subsequent classes and decline
//!   the update for the entire module.
//! - Computed member names do not support hot updates.
//! - Private names resolve against the innermost class, even for accesses to an outer class.
//! - A nested constructor can mask subsequent value returns in the enclosing constructor.
//! - Rewritten private members are public, and `#x in obj` becomes a string property check.
//! - `_hmrKeep` recognizes only direct `createStore` calls. Aliases and `gem.createStore`
//!   bypass it. Loading the same file twice on one page shares a single store.
//! - Except for dependency functions, decorator arguments are evaluated only at class definition.
//! - New instances retain the original field initializers. Newly added attributes are absent
//!   from `observedAttributes`, so the runtime reads their initial values from the DOM on first access.
//! - Updated static values are visible through the new class name. `this.constructor` still points to the original class.
//! - Changed template literals create new templates and rebuild their DOM.

use std::{mem, vec};

use indexmap::IndexSet;
use once_cell::sync::Lazy;
use regex::Regex;
use serde::Deserialize;
use swc_common::DUMMY_SP;
use swc_core::{
    atoms::Atom,
    ecma::visit::{noop_visit_mut_type, VisitMut, VisitMutWith},
    quote,
};
use swc_ecma_ast::{
    op, ArrayLit, ArrowExpr, ArrowFunctionBody, BinExpr, BlockStmt, CallExpr, Callee, Class,
    ClassMember, ClassMethod, ClassProp, Constructor, Decl, Decorator, ExportDecl, Expr,
    ExprOrSpread, Function, FunctionBody, Ident, IdentName, ImportSpecifier, Lit, MemberExpr,
    MemberProp, MetaPropKind, MethodKind, ModuleDecl, ModuleItem, Param, ParamOrTsParamProp, Pat,
    PropName, RestPat, ReturnStmt, StaticBlock, Stmt, Str, ThisExpr, VarDecl,
};

use super::hash_string;

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum HmrTarget {
    #[default]
    WebpackHot,
    ImportMetaHot,
    ModuleHot,
    None,
}

#[derive(Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(untagged)]
pub enum HmrConfig {
    #[default]
    Disabled,
    Enabled(bool),
    Target(HmrTarget),
}

impl HmrConfig {
    pub fn target(&self) -> Option<HmrTarget> {
        match self {
            HmrConfig::Disabled => None,
            HmrConfig::Enabled(false) => None,
            HmrConfig::Enabled(true) => Some(HmrTarget::WebpackHot),
            HmrConfig::Target(HmrTarget::None) => None,
            HmrConfig::Target(target) => Some(*target),
        }
    }
}

static DASH_REG: Lazy<Regex> = Lazy::new(|| Regex::new(r"-").unwrap());
static HASH_KEY_PREFIX: &str = "hash_";
static KEEP_FNS: [&str; 1] = ["createStore"];

#[derive(Default)]
struct TransformVisitor {
    filename: String,
    class_index: usize,
    has_element: bool,
    class_stack: Vec<String>,
    need_reload: bool,
    imported_names: IndexSet<Atom>,
    kept_names: IndexSet<Atom>,
    target: HmrTarget,
    // Used to check if the constructor has a `return` with a value. Temporarily resets upon entering an inner function.
    in_constructor: bool,
}

impl TransformVisitor {
    fn keep_var_decl(&mut self, var: &mut VarDecl) {
        if self.filename.is_empty() {
            return;
        }
        for decl in var.decls.iter_mut() {
            let (Pat::Ident(name), Some(init)) = (&decl.name, &mut decl.init) else {
                continue;
            };
            let is_keep_call = init
                .as_call()
                .and_then(|call| call.callee.as_expr())
                .and_then(|callee| callee.as_ident())
                .is_some_and(|ident| KEEP_FNS.contains(&ident.sym.as_str()));
            if !is_keep_call {
                continue;
            }
            let sym = name.id.sym.clone();
            // Rspack does not support `import.meta.webpackHot.data` without using `hot.data`.
            let key = format!("{:x}_{}", hash_string(&self.filename), sym);
            let origin = mem::take(&mut **init);
            **init = quote!(
                "(globalThis._hmrKeep || ((_, fn) => fn()))($key, () => $init)" as Expr,
                key: Expr = Expr::Lit(Lit::Str(key.into())),
                init: Expr = origin,
            );
            self.kept_names.insert(sym);
        }
    }

    fn get_current_tag_name(&self) -> &str {
        self.class_stack.last().unwrap()
    }

    fn store_arg_is_local(&self, expr: &Expr) -> bool {
        match expr {
            Expr::Ident(ident) => {
                !self.imported_names.contains(&ident.sym) && !self.kept_names.contains(&ident.sym)
            }
            Expr::Member(member) => match &*member.obj {
                Expr::Ident(ident) => !self.imported_names.contains(&ident.sym),
                _ => true,
            },
            _ => true,
        }
    }

    fn get_class_name(&mut self, node: &mut Class) -> String {
        let tag_name = node
            .decorators
            .iter()
            .find(|x| {
                if let Some(call_expr) = x.expr.as_call() {
                    if let Callee::Expr(b) = &call_expr.callee {
                        if let Some(Ident { sym, .. }) = b.as_ident() {
                            if sym.as_str() == "customElement" {
                                return true;
                            }
                        }
                    }
                }
                false
            })
            .map(|x| {
                if let Some(ExprOrSpread { expr, .. }) = x.expr.as_call().unwrap().args.first() {
                    if let Some(Lit::Str(tag_name)) = expr.as_lit() {
                        return tag_name.value.as_str().unwrap_or_default().to_string();
                    }
                }
                Default::default()
            });
        if let Some(tag_name) = tag_name {
            return tag_name;
        }
        if self.filename.is_empty() {
            return String::new();
        }
        self.class_index += 1;
        format!(
            "{}{:x}",
            HASH_KEY_PREFIX,
            hash_string(&format!("{}{}", self.filename, self.class_index))
        )
    }
}

fn get_shadow_ident(
    origin_ident: &IdentName,
    key: &str,
    is_private: bool,
    method_kind: MethodKind,
) -> IdentName {
    let kind_suffix = match method_kind {
        MethodKind::Getter => "_get",
        MethodKind::Setter => "_set",
        _ => "",
    };
    format!(
        "_hmr_{}_{}_{}{}",
        if is_private { "private" } else { "public" },
        &DASH_REG.replace_all(key, "_"),
        origin_ident.as_ref(),
        kind_suffix,
    )
    .into()
}

fn get_private_ident(origin_ident: &IdentName, key: &str) -> IdentName {
    format!(
        "_private_{}_{}",
        &DASH_REG.replace_all(key, "_"),
        origin_ident.as_ref()
    )
    .into()
}

fn gen_shadow_member(
    shadow_ident: &IdentName,
    is_static: bool,
    body: Option<FunctionBody>,
    params: Vec<Param>,
    is_async: bool,
    is_generator: bool,
) -> ClassMember {
    ClassMember::Method(ClassMethod {
        is_static,
        key: PropName::Ident(shadow_ident.clone()),
        function: Box::new(Function {
            is_async,
            is_generator,
            params,
            body,
            ..Default::default()
        }),
        ..Default::default()
    })
}

fn gen_proxy_arg() -> Vec<Pat> {
    vec![Pat::Rest(RestPat {
        arg: Box::new(Pat::Ident("args".into())),
        dot3_token: DUMMY_SP,
        span: DUMMY_SP,
        type_ann: None,
    })]
}

fn gen_proxy_this_expr(shadow_ident: &IdentName) -> Expr {
    Expr::Member(MemberExpr {
        obj: Box::new(Expr::This(ThisExpr { span: DUMMY_SP })),
        prop: MemberProp::Ident(shadow_ident.clone()),
        ..Default::default()
    })
}

fn gen_proxy_body(shadow_ident: &IdentName) -> FunctionBody {
    let this_expr = gen_proxy_this_expr(shadow_ident);
    FunctionBody {
        stmts: vec![quote!(
            "return $expr(...args);" as Stmt,
            expr: Expr = this_expr
        )],
        ..Default::default()
    }
}

fn gen_proxy_body_getter(shadow_ident: &IdentName) -> FunctionBody {
    let this_expr = gen_proxy_this_expr(shadow_ident);
    FunctionBody {
        stmts: vec![quote!(
            "return $expr();" as Stmt,
            expr: Expr = this_expr
        )],
        ..Default::default()
    }
}

fn gen_proxy_body_setter(shadow_ident: &IdentName) -> FunctionBody {
    let this_expr = gen_proxy_this_expr(shadow_ident);
    FunctionBody {
        stmts: vec![quote!(
            "$expr(value);" as Stmt,
            expr: Expr = this_expr
        )],
        ..Default::default()
    }
}

fn gen_proxy_body_constructor(shadow_ident: &IdentName, has_super: &bool) -> FunctionBody {
    let this_expr = gen_proxy_this_expr(shadow_ident);
    let mut stmts = vec![];
    if *has_super {
        stmts.push(quote!("super();" as Stmt));
    }
    stmts.push(quote!(
        "$expr(...args);" as Stmt,
        expr: Expr = this_expr
    ));
    FunctionBody {
        stmts,
        ..Default::default()
    }
}

fn replace_to_proxy_function(
    func: &mut Function,
    shadow_ident: &IdentName,
    is_getter: bool,
    is_setter: bool,
) -> (Option<FunctionBody>, Vec<Param>) {
    if is_getter {
        return (
            mem::replace(&mut func.body, gen_proxy_body_getter(shadow_ident).into()),
            vec![],
        );
    }
    if is_setter {
        // The setter must have exactly one parameter and cannot use rest parameters. Otherwise, downstream parsing will fail.
        return (
            mem::replace(&mut func.body, gen_proxy_body_setter(shadow_ident).into()),
            mem::replace(
                &mut func.params,
                vec![Param::from(Pat::Ident("value".into()))],
            ),
        );
    }
    (
        mem::replace(&mut func.body, gen_proxy_body(shadow_ident).into()),
        mem::replace(
            &mut func.params,
            gen_proxy_arg().drain(..).map(|x| x.into()).collect(),
        ),
    )
}

fn replace_to_proxy_function_for_constructor(
    constructor: &mut Constructor,
    shadow_ident: &IdentName,
    has_super: &bool,
) -> (Option<FunctionBody>, Vec<Param>) {
    let body = mem::replace(
        &mut constructor.body,
        gen_proxy_body_constructor(shadow_ident, has_super).into(),
    );
    let mut params = mem::replace(
        &mut constructor.params,
        gen_proxy_arg()
            .drain(..)
            .map(|x| ParamOrTsParamProp::Param(x.into()))
            .collect(),
    );
    (
        body.map(|mut b| FunctionBody {
            stmts: b
                .stmts
                .drain(..)
                .filter(|stmt| {
                    if let Stmt::Expr(stmt_expr) = stmt {
                        if let Some(call) = stmt_expr.expr.as_call() {
                            if let Callee::Super(_) = call.callee {
                                return false;
                            }
                        }
                    }
                    true
                })
                .collect(),
            ..b
        }),
        params
            .drain(..)
            .map(|param| {
                if let ParamOrTsParamProp::Param(p) = param {
                    p
                } else {
                    unreachable!()
                }
            })
            .collect(),
    )
}

fn replace_to_proxy_arrow(
    func: &mut ArrowExpr,
    shadow_ident: &IdentName,
) -> (FunctionBody, Vec<Param>) {
    let origin_body = mem::replace(
        &mut func.body,
        Box::new(ArrowFunctionBody::FunctionBody(gen_proxy_body(
            shadow_ident,
        ))),
    );
    (
        match *origin_body {
            ArrowFunctionBody::FunctionBody(body) => body,
            ArrowFunctionBody::Expr(expr) => FunctionBody {
                stmts: vec![quote!(
                    "return $expr;" as Stmt,
                    expr: Expr = *expr
                )],
                ..Default::default()
            },
            #[cfg(swc_ast_unknown)]
            _ => swc_common::unknown!(),
        },
        mem::replace(&mut func.params, gen_proxy_arg())
            .drain(..)
            .map(|x| x.into())
            .collect(),
    )
}

fn transform_fn(
    node: ClassMember,
    key: &str,
    has_super: &bool,
) -> (ClassMember, Option<ClassMember>) {
    match node {
        ClassMember::Constructor(mut constructor) => {
            let shadow_ident = get_shadow_ident(
                &IdentName::from("constructor"),
                key,
                false,
                MethodKind::Method,
            );
            let (body, params) = replace_to_proxy_function_for_constructor(
                &mut constructor,
                &shadow_ident,
                has_super,
            );
            (
                ClassMember::Constructor(Constructor { ..constructor }),
                Some(gen_shadow_member(
                    &shadow_ident,
                    false,
                    body,
                    params,
                    false,
                    false,
                )),
            )
        }
        ClassMember::Method(mut method) => {
            if let Some(origin_ident) = method.key.as_ident() {
                let shadow_ident = get_shadow_ident(origin_ident, key, false, method.kind);
                let (body, params) = replace_to_proxy_function(
                    &mut method.function,
                    &shadow_ident,
                    method.kind == MethodKind::Getter,
                    method.kind == MethodKind::Setter,
                );
                // The proxy directly returns the result of the shadow method (Promise/iterator)
                let is_async = mem::take(&mut method.function.is_async);
                let is_generator = mem::take(&mut method.function.is_generator);
                (
                    ClassMember::Method(ClassMethod { ..method }),
                    Some(gen_shadow_member(
                        &shadow_ident,
                        method.is_static,
                        body,
                        params,
                        is_async,
                        is_generator,
                    )),
                )
            } else {
                (ClassMember::Method(method), None)
            }
        }
        ClassMember::PrivateMethod(mut method) => {
            let origin_ident = IdentName::new(method.key.name, DUMMY_SP);
            let private_ident = PropName::Ident(get_private_ident(&origin_ident, key));
            let shadow_ident = get_shadow_ident(&origin_ident, key, true, method.kind);
            let (body, params) = replace_to_proxy_function(
                &mut method.function,
                &shadow_ident,
                method.kind == MethodKind::Getter,
                method.kind == MethodKind::Setter,
            );
            let is_async = mem::take(&mut method.function.is_async);
            let is_generator = mem::take(&mut method.function.is_generator);
            (
                ClassMember::Method(ClassMethod {
                    key: private_ident,
                    accessibility: method.accessibility,
                    is_abstract: method.is_abstract,
                    is_optional: method.is_optional,
                    is_override: method.is_override,
                    function: method.function,
                    is_static: method.is_static,
                    kind: method.kind,
                    span: method.span,
                }),
                Some(gen_shadow_member(
                    &shadow_ident,
                    method.is_static,
                    body,
                    params,
                    is_async,
                    is_generator,
                )),
            )
        }
        ClassMember::ClassProp(mut prop) => {
            // Computation property name not supported
            if let (Some(origin_ident), Some(v)) = (prop.key.as_ident(), prop.value.as_mut()) {
                if let Some(func) = v.as_mut_arrow() {
                    let shadow_ident =
                        get_shadow_ident(origin_ident, key, false, MethodKind::Method);
                    let (body, params) = replace_to_proxy_arrow(func, &shadow_ident);
                    let is_async = func.is_async;
                    return (
                        ClassMember::ClassProp(ClassProp { ..prop }),
                        Some(gen_shadow_member(
                            &shadow_ident,
                            prop.is_static,
                            Some(body),
                            params,
                            is_async,
                            false,
                        )),
                    );
                }
            }
            (ClassMember::ClassProp(prop), None)
        }
        ClassMember::PrivateProp(mut prop) => {
            let origin_ident = IdentName::new(prop.key.name, DUMMY_SP);
            let private_ident = PropName::Ident(get_private_ident(&origin_ident, key));
            if let Some(ref mut v) = prop.value {
                if let Some(func) = v.as_mut_arrow() {
                    let shadow_ident =
                        get_shadow_ident(&origin_ident, key, true, MethodKind::Method);
                    let (body, params) = replace_to_proxy_arrow(func, &shadow_ident);
                    let is_async = func.is_async;
                    return (
                        ClassMember::ClassProp(ClassProp {
                            key: private_ident,
                            accessibility: prop.accessibility,
                            is_optional: prop.is_optional,
                            is_override: prop.is_override,
                            is_static: prop.is_static,
                            span: prop.span,
                            decorators: prop.decorators,
                            definite: prop.definite,
                            readonly: prop.readonly,
                            value: prop.value,
                            type_ann: prop.type_ann,
                            ..Default::default()
                        }),
                        Some(gen_shadow_member(
                            &shadow_ident,
                            prop.is_static,
                            Some(body),
                            params,
                            is_async,
                            false,
                        )),
                    );
                }
            }
            (
                ClassMember::ClassProp(ClassProp {
                    key: private_ident,
                    accessibility: prop.accessibility,
                    is_optional: prop.is_optional,
                    is_override: prop.is_override,
                    is_static: prop.is_static,
                    span: prop.span,
                    decorators: prop.decorators,
                    definite: prop.definite,
                    readonly: prop.readonly,
                    value: prop.value,
                    type_ann: prop.type_ann,
                    ..Default::default()
                }),
                None,
            )
        }
        _ => (node, None),
    }
}

#[derive(Default)]
struct FieldProp {
    name: String,
    kind: String,
    is_static: bool,
    // Shadow method name for function members. Generates a proxy for runtime-added arrow function fields
    shadow: Option<String>,
}

impl FieldProp {
    fn new(name: &str, kind: &str) -> FieldProp {
        FieldProp {
            name: name.to_string(),
            kind: kind.to_string(),
            ..Default::default()
        }
    }

    fn set_static(mut self, is_static: bool) -> FieldProp {
        self.is_static = is_static;
        self
    }
}

fn get_field_type(sym: &Atom, decorators: &Vec<Decorator>) -> FieldProp {
    let name = sym.as_str();
    for x in decorators {
        if let Some(ident) = x.expr.as_ident() {
            return match ident.sym.as_str() {
                kind @ ("attribute" | "boolattribute" | "numattribute" | "property" | "emitter"
                | "globalemitter" | "state" | "part" | "slot") => FieldProp::new(name, kind),
                _ => FieldProp::new(name, "other"),
            };
        }
    }
    FieldProp::new(name, "other")
}

fn get_field(origin_member: &ClassMember) -> Option<FieldProp> {
    match origin_member {
        ClassMember::ClassProp(prop) => {
            if let Some(ident) = prop.key.as_ident() {
                return Some(
                    get_field_type(&ident.sym, &prop.decorators).set_static(prop.is_static),
                );
            }
            None
        }
        ClassMember::PrivateProp(prop) => {
            Some(get_field_type(&prop.key.name, &prop.decorators).set_static(prop.is_static))
        }
        _ => None,
    }
}

/// Function members: marked as `other` if decorated (refresh required on add/delete). Marked as `ctor` for constructors
fn get_fn_field(origin_member: &ClassMember, shadow_member: &ClassMember) -> Option<FieldProp> {
    let ClassMember::Method(shadow) = shadow_member else {
        return None;
    };
    let field = match origin_member {
        ClassMember::Constructor(_) => FieldProp::new("constructor", "ctor"),
        ClassMember::Method(method) => {
            let kind = if method.function.decorators.is_empty() {
                "method"
            } else {
                "other"
            };
            FieldProp::new(&method.key.as_ident()?.sym, kind).set_static(method.is_static)
        }
        ClassMember::ClassProp(prop) => {
            let kind = if prop.decorators.is_empty() {
                "fn"
            } else {
                "other"
            };
            FieldProp::new(&prop.key.as_ident()?.sym, kind).set_static(prop.is_static)
        }
        _ => return None,
    };
    Some(FieldProp {
        shadow: Some(shadow.key.as_ident()?.sym.to_string()),
        ..field
    })
}

fn gen_hmr_props(props: Vec<Option<FieldProp>>) -> ClassMember {
    let elements = props
        .iter()
        .filter(|x| x.is_some())
        .map(|x| {
            x.as_ref().map(
                |FieldProp {
                     name,
                     kind,
                     is_static,
                     shadow,
                 }| {
                    let p_name = Expr::Lit(Lit::Str(name.clone().into()));
                    let p_type = Expr::Lit(Lit::Str(kind.clone().into()));
                    let p_static = Expr::Lit(Lit::Bool((*is_static).into()));
                    let expr = match shadow {
                        Some(shadow) => quote!(
                            "[$prop_name, $field_type, $is_static, $shadow]" as Expr,
                            prop_name: Expr = p_name,
                            field_type: Expr = p_type,
                            is_static: Expr = p_static,
                            shadow: Expr = Expr::Lit(Lit::Str(shadow.clone().into())),
                        ),
                        None => quote!(
                            "[$prop_name, $field_type, $is_static]" as Expr,
                            prop_name: Expr = p_name,
                            field_type: Expr = p_type,
                            is_static: Expr = p_static,
                        ),
                    };
                    ExprOrSpread {
                        spread: None,
                        expr: Box::new(expr),
                    }
                },
            )
        })
        .collect();
    let arr_expr = Expr::Array(ArrayLit {
        elems: elements,
        ..Default::default()
    });
    ClassMember::StaticBlock(StaticBlock {
        body: BlockStmt {
            stmts: vec![quote!(
                "this._defined_fields_ = $arr_expr;" as Stmt,
                arr_expr: Expr = arr_expr
            )],
            ..Default::default()
        },
        ..Default::default()
    })
}

fn gen_register_class(name: &str) -> Decorator {
    let name = Expr::Lit(Lit::Str(name.into()));
    Decorator {
        expr: Box::new(quote!(
            "(globalThis._hmrRegisterClass ? globalThis._hmrRegisterClass($key) : Function.prototype)" as Expr,
            key: Expr = name,
        )),
        ..Default::default()
    }
}

impl VisitMut for TransformVisitor {
    noop_visit_mut_type!();

    fn visit_mut_member_expr(&mut self, node: &mut MemberExpr) {
        node.visit_mut_children_with(self);

        if let Some(private_name) = node.prop.as_private_name() {
            node.prop = MemberProp::Ident(get_private_ident(
                &IdentName::new(private_name.name.clone(), DUMMY_SP),
                self.get_current_tag_name(),
            ));
        }
    }

    fn visit_mut_bin_expr(&mut self, node: &mut BinExpr) {
        node.visit_mut_children_with(self);

        if node.op == op!("in") {
            if let Expr::PrivateName(private_name) = node.left.as_ref() {
                let private_ident = get_private_ident(
                    &IdentName::new(private_name.name.clone(), DUMMY_SP),
                    self.get_current_tag_name(),
                );
                *node.left = Expr::Lit(Lit::Str(Str::from(private_ident.sym.clone())));
            }
        }
    }

    fn visit_mut_constructor(&mut self, node: &mut Constructor) {
        self.in_constructor = true;
        node.visit_mut_children_with(self);
        self.in_constructor = false;
    }

    fn visit_mut_function(&mut self, node: &mut Function) {
        let saved = self.in_constructor;
        self.in_constructor = false;
        node.visit_mut_children_with(self);
        self.in_constructor = saved;
    }

    fn visit_mut_arrow_expr(&mut self, node: &mut ArrowExpr) {
        let saved = self.in_constructor;
        self.in_constructor = false;
        node.visit_mut_children_with(self);
        self.in_constructor = saved;
    }

    fn visit_mut_param_or_ts_param_prop(&mut self, node: &mut ParamOrTsParamProp) {
        if let ParamOrTsParamProp::TsParamProp(_) = node {
            if self.in_constructor {
                self.need_reload = true;
            }
        }
    }

    fn visit_mut_call_expr(&mut self, node: &mut CallExpr) {
        node.visit_mut_children_with(self);

        if let Callee::Super(_) = node.callee {
            if !node.args.is_empty() {
                self.need_reload = true;
            }
        }
    }

    fn visit_mut_import_specifier(&mut self, node: &mut ImportSpecifier) {
        self.imported_names.insert(node.local().sym.clone());
        node.visit_mut_children_with(self);
    }

    fn visit_mut_meta_prop_kind(&mut self, node: &mut MetaPropKind) {
        if node == &MetaPropKind::NewTarget {
            self.need_reload = true;
        }
    }

    fn visit_mut_return_stmt(&mut self, node: &mut ReturnStmt) {
        node.visit_mut_children_with(self);

        if self.in_constructor && node.arg.is_some() {
            self.need_reload = true;
        }
    }

    fn visit_mut_class(&mut self, node: &mut Class) {
        let has_super = node.super_class.is_some();
        let class_name = self.get_class_name(node);

        if !class_name.is_empty() {
            self.class_stack.push(class_name.clone());
            let snapshot = node.body.clone();
            node.visit_mut_children_with(self);
            self.class_stack.pop();

            if !self.need_reload {
                for decorator in &node.decorators {
                    if let Some(call) = decorator.expr.as_call() {
                        if let Callee::Expr(callee) = &call.callee {
                            if let Some(Ident { sym, .. }) = callee.as_ident() {
                                if sym.as_str() == "connectStore" {
                                    if let Some(ExprOrSpread { expr, .. }) = call.args.first() {
                                        if self.store_arg_is_local(expr) {
                                            self.need_reload = true;
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if self.need_reload {
                node.body = snapshot;
                return;
            }

            if !class_name.starts_with(HASH_KEY_PREFIX) {
                self.has_element = true;
            }

            let mut props = vec![];
            let mut body = vec![];
            while let Some(item) = node.body.pop() {
                let (origin_member, append) = transform_fn(item, &class_name, &has_super);

                props.push(match &append {
                    Some(shadow_member) => get_fn_field(&origin_member, shadow_member),
                    None => get_field(&origin_member),
                });

                body.push(origin_member);

                if let Some(shadow_member) = append {
                    body.push(shadow_member);
                }
            }
            body.reverse();
            node.body = body;

            node.body.push(gen_hmr_props(props));
            node.decorators.push(gen_register_class(&class_name));
        } else {
            self.need_reload = true;
        }
    }

    fn visit_mut_module_items(&mut self, node: &mut Vec<ModuleItem>) {
        // Pre-process before class initialization; `connectStore` must check if the store is retained.
        for item in node.iter_mut() {
            let var = match item {
                ModuleItem::Stmt(Stmt::Decl(Decl::Var(var))) => var,
                ModuleItem::ModuleDecl(ModuleDecl::ExportDecl(ExportDecl {
                    decl: Decl::Var(var),
                    ..
                })) => var,
                _ => continue,
            };
            self.keep_var_decl(var);
        }

        node.visit_mut_children_with(self);

        let Some(hot_expr) = gen_hot_expr(self.target) else {
            return;
        };

        if self.need_reload {
            // `import.meta.hot` has no `decline`; updates may be accepted and ignored by the importing side.
            // So when the module is re-executed, simply refresh the page.
            if self.target == HmrTarget::ImportMetaHot {
                node.push(quote!(
                    "
                    if ($hot) {
                        if ($hot.data.gemLoaded) location.reload();
                        $hot.data.gemLoaded = true;
                    }
                    " as ModuleItem,
                    hot: Expr = hot_expr
                ));
                return;
            }
            node.push(quote!(
                "
                if ($hot) {
                    $hot.decline();
                }
                " as ModuleItem,
                hot: Expr = hot_expr
            ));
        } else if self.has_element {
            node.push(quote!(
                "
                if ($hot) {
                    $hot.accept();
                }
                " as ModuleItem,
                hot: Expr = hot_expr
            ));
        }
    }
}

fn gen_hot_expr(target: HmrTarget) -> Option<Expr> {
    match target {
        HmrTarget::None => None,
        HmrTarget::WebpackHot => Some(quote!("import.meta.webpackHot" as Expr)),
        HmrTarget::ImportMetaHot => Some(quote!("import.meta.hot" as Expr)),
        HmrTarget::ModuleHot => Some(quote!("module.hot" as Expr)),
    }
}

pub fn hmr_transform(filename: Option<String>, target: HmrTarget) -> impl VisitMut {
    TransformVisitor {
        filename: filename.unwrap_or_default(),
        target,
        ..Default::default()
    }
}
