//! 把 `@agentTool()` 的 JSDoc / 参数类型补进装饰器参数。
//!
//! 运行时装饰器在 `@mantou/gemkit`，这里只处理语法：
//! - `@agentTool` -> `@agentTool({ ... })`
//! - JSDoc 摘要 -> `description`
//! - `@param` 描述 -> 参数 schema 的 `description`
//! - 参数类型 -> `inputSchema` / `parameters`
//!
//! SWC 没有类型检查器，跨文件类型会退化成宽松 schema；需要精确描述时显式传 `inputSchema`。

use indexmap::IndexMap;
use swc_common::{
    comments::{Comment, CommentKind, Comments},
    Span, Spanned, DUMMY_SP,
};
use swc_ecma_ast::*;
use swc_ecma_visit::{noop_visit_mut_type, VisitMut, VisitMutWith};

#[derive(Clone, Default)]
struct JsDoc {
    description: Option<String>,
    params: IndexMap<String, ParamDoc>,
}

#[derive(Clone, Default)]
struct ParamDoc {
    description: String,
    type_text: Option<String>,
    optional: bool,
}

struct ParamInfo {
    name: String,
    ty: Option<TsType>,
    optional: bool,
    object_pat: bool,
}

#[derive(Default)]
struct Generated {
    description: Option<String>,
    schema: Option<Expr>,
    parameters: Option<Vec<String>>,
}

struct AgentToolVisitor<C: Comments> {
    comments: C,
}

impl<C: Comments> AgentToolVisitor<C> {
    fn is_agent_tool_decorator(decorator: &Decorator) -> bool {
        callee_ident(&decorator.expr).is_some_and(|ident| ident.sym == "agentTool")
    }

    fn get_jsdoc(&self, spans: &[Span]) -> Option<JsDoc> {
        for span in spans {
            let Some(comments) = self.comments.get_leading(span.lo) else {
                continue;
            };
            for comment in comments.iter().rev() {
                if let Some(doc) = parse_jsdoc(comment) {
                    return Some(doc);
                }
            }
        }
        None
    }

    fn process_method(&mut self, function: &mut Function, key_span: Span) {
        let Some(index) = function
            .decorators
            .iter()
            .position(|x| Self::is_agent_tool_decorator(x))
        else {
            return;
        };
        let spans = [function.span, key_span, function.decorators[index].span];
        let doc = self.get_jsdoc(&spans);
        let generated = build_generated(&function.params, doc.as_ref());
        fill_decorator(&mut function.decorators[index], generated);
    }
}

impl<C: Comments> VisitMut for AgentToolVisitor<C> {
    noop_visit_mut_type!();

    fn visit_mut_class_member(&mut self, node: &mut ClassMember) {
        node.visit_mut_children_with(self);
        match node {
            ClassMember::Method(method) if method.kind == MethodKind::Method => {
                self.process_method(&mut method.function, method.key.span());
            }
            ClassMember::PrivateMethod(method) if method.kind == MethodKind::Method => {
                self.process_method(&mut method.function, method.key.span);
            }
            _ => {}
        }
    }
}

pub fn agent_tool_transform<C: Comments>(comments: C) -> impl VisitMut {
    AgentToolVisitor { comments }
}

fn callee_ident(expr: &Expr) -> Option<&Ident> {
    match expr {
        Expr::Ident(ident) => Some(ident),
        Expr::Paren(paren) => callee_ident(&paren.expr),
        Expr::Call(call) => match &call.callee {
            Callee::Expr(expr) => callee_ident(expr),
            _ => None,
        },
        _ => None,
    }
}

fn parse_jsdoc(comment: &Comment) -> Option<JsDoc> {
    if comment.kind != CommentKind::Block || !comment.text.starts_with('*') {
        return None;
    }

    let mut doc = JsDoc::default();
    let mut description = Vec::new();
    let mut current_param: Option<String> = None;
    let mut in_description = true;

    for line in comment.text.lines() {
        let line = line.trim_start();
        let line = line.strip_prefix('*').unwrap_or(line).trim_start();
        if line.is_empty() {
            if in_description && !description.is_empty() {
                description.push(String::new());
            }
            continue;
        }

        if let Some(rest) = line.strip_prefix("@description") {
            in_description = true;
            current_param = None;
            description.push(rest.trim().to_string());
            continue;
        }

        if let Some(rest) = line.strip_prefix("@param") {
            in_description = false;
            if let Some((name, param_doc)) = parse_param(rest) {
                current_param = Some(name.clone());
                doc.params.insert(name, param_doc);
            }
            continue;
        }

        if line.starts_with('@') {
            in_description = false;
            current_param = None;
            continue;
        }

        if in_description {
            description.push(line.to_string());
        } else if let Some(name) = &current_param {
            if let Some(param) = doc.params.get_mut(name) {
                if !param.description.is_empty() {
                    param.description.push(' ');
                }
                param.description.push_str(line);
            }
        }
    }

    while description.last().is_some_and(|x| x.is_empty()) {
        description.pop();
    }
    if !description.is_empty() {
        doc.description = Some(description.join("\n"));
    }
    Some(doc)
}

fn parse_param(rest: &str) -> Option<(String, ParamDoc)> {
    let rest = rest.trim_start();
    let (type_text, rest) = if let Some(rest) = rest.strip_prefix('{') {
        let (ty, rest) = rest.split_once('}')?;
        (Some(ty.trim().to_string()), rest.trim_start())
    } else {
        (None, rest)
    };
    let mut parts = rest.splitn(2, char::is_whitespace);
    let raw_name = parts.next()?.trim();
    if raw_name.is_empty() {
        return None;
    }
    let optional = raw_name.starts_with('[');
    let name = raw_name
        .trim_start_matches('[')
        .trim_end_matches(']')
        .split('=')
        .next()
        .unwrap_or(raw_name)
        .to_string();
    let description = parts
        .next()
        .unwrap_or("")
        .trim()
        .trim_start_matches('-')
        .trim()
        .to_string();
    Some((
        name,
        ParamDoc {
            description,
            type_text,
            optional,
        },
    ))
}

fn build_generated(params: &[Param], doc: Option<&JsDoc>) -> Generated {
    let description = doc.and_then(|doc| doc.description.clone());
    let params: Vec<ParamInfo> = params
        .iter()
        .enumerate()
        .map(|(index, param)| param_info(param, index))
        .collect();
    if params.is_empty() {
        return Generated {
            description,
            ..Default::default()
        };
    }

    let docs = doc.map(|doc| doc.params.clone()).unwrap_or_default();
    if params.len() == 1
        && (params[0].object_pat || params[0].ty.as_ref().is_some_and(is_object_type))
    {
        let mut schema = match &params[0].ty {
            Some(TsType::TsTypeLit(type_lit)) => object_schema(&type_lit.members, &docs),
            Some(ty) => schema_expr(ty),
            None if params[0].object_pat => docs_object_schema(&docs),
            None => empty_schema(),
        };
        if let Some(param_doc) = docs.get(&params[0].name) {
            add_description(&mut schema, &param_doc.description);
        }
        return Generated {
            description,
            schema: Some(ensure_object_schema(schema)),
            parameters: None,
        };
    }

    let mut properties = Vec::new();
    let mut required = Vec::new();
    for param in &params {
        let param_doc = docs.get(&param.name);
        let schema = param_schema(param, param_doc);
        properties.push(prop(&param.name, schema));
        if !param.optional {
            required.push(str_expr(&param.name));
        }
    }
    let mut entries = vec![
        prop("type", str_expr("object")),
        prop("properties", object(properties)),
    ];
    if !required.is_empty() {
        entries.push(prop("required", array(required)));
    }
    Generated {
        description,
        schema: Some(object(entries)),
        parameters: Some(params.into_iter().map(|param| param.name).collect()),
    }
}

fn param_info(param: &Param, index: usize) -> ParamInfo {
    match &param.pat {
        Pat::Ident(ident) => ParamInfo {
            name: ident.id.sym.to_string(),
            ty: ident.type_ann.as_ref().map(|ann| (*ann.type_ann).clone()),
            optional: ident.id.optional,
            object_pat: false,
        },
        Pat::Assign(assign) => {
            let mut info = param_info(
                &Param {
                    span: param.span,
                    decorators: Vec::new(),
                    pat: (*assign.left).clone(),
                },
                index,
            );
            info.optional = true;
            info
        }
        Pat::Rest(rest) => param_info(
            &Param {
                span: param.span,
                decorators: Vec::new(),
                pat: (*rest.arg).clone(),
            },
            index,
        ),
        Pat::Object(object) => ParamInfo {
            name: format!("arg{index}"),
            ty: object.type_ann.as_ref().map(|ann| (*ann.type_ann).clone()),
            optional: object.optional,
            object_pat: true,
        },
        Pat::Array(array) => ParamInfo {
            name: format!("arg{index}"),
            ty: array.type_ann.as_ref().map(|ann| (*ann.type_ann).clone()),
            optional: array.optional,
            object_pat: false,
        },
        _ => ParamInfo {
            name: format!("arg{index}"),
            ty: None,
            optional: false,
            object_pat: false,
        },
    }
}

fn param_schema(param: &ParamInfo, doc: Option<&ParamDoc>) -> Expr {
    let mut schema = match &param.ty {
        Some(ty) => schema_expr(ty),
        None => doc
            .and_then(|doc| doc.type_text.as_deref())
            .and_then(jsdoc_type_schema)
            .unwrap_or_else(empty_schema),
    };
    if let Some(doc) = doc {
        add_description(&mut schema, &doc.description);
    }
    schema
}

fn is_object_type(ty: &TsType) -> bool {
    match ty {
        TsType::TsTypeLit(_) => true,
        TsType::TsKeywordType(keyword) => {
            matches!(keyword.kind, TsKeywordTypeKind::TsObjectKeyword)
        }
        TsType::TsMappedType(_) => true,
        TsType::TsTypeRef(type_ref) => {
            let name = type_ref_name(type_ref);
            !matches!(
                name.as_str(),
                "Array"
                    | "ReadonlyArray"
                    | "Date"
                    | "Promise"
                    | "String"
                    | "Number"
                    | "Boolean"
                    | "BigInt"
                    | "Symbol"
            )
        }
        TsType::TsParenthesizedType(ty) => is_object_type(&ty.type_ann),
        TsType::TsTypeOperator(ty) => is_object_type(&ty.type_ann),
        TsType::TsUnionOrIntersectionType(TsUnionOrIntersectionType::TsUnionType(ty)) => ty
            .types
            .iter()
            .all(|ty| is_object_type(ty) || is_nullish_type(ty)),
        TsType::TsUnionOrIntersectionType(TsUnionOrIntersectionType::TsIntersectionType(ty)) => {
            ty.types.iter().all(|ty| is_object_type(ty))
        }
        _ => false,
    }
}

fn is_nullish_type(ty: &TsType) -> bool {
    matches!(
        ty,
        TsType::TsKeywordType(TsKeywordType {
            kind: TsKeywordTypeKind::TsUndefinedKeyword | TsKeywordTypeKind::TsNullKeyword,
            ..
        })
    )
}

fn schema_expr(ty: &TsType) -> Expr {
    match ty {
        TsType::TsKeywordType(keyword) => keyword_schema(keyword.kind),
        TsType::TsLitType(lit) => literal_schema(&lit.lit),
        TsType::TsUnionOrIntersectionType(TsUnionOrIntersectionType::TsUnionType(union)) => {
            union_schema(&union.types)
        }
        TsType::TsUnionOrIntersectionType(TsUnionOrIntersectionType::TsIntersectionType(_)) => {
            empty_schema()
        }
        TsType::TsArrayType(array) => object(vec![
            prop("type", str_expr("array")),
            prop("items", schema_expr(&array.elem_type)),
        ]),
        TsType::TsTupleType(_) => object(vec![
            prop("type", str_expr("array")),
            prop("items", empty_schema()),
        ]),
        TsType::TsTypeLit(type_lit) => object_schema(&type_lit.members, &IndexMap::new()),
        TsType::TsParenthesizedType(ty) => schema_expr(&ty.type_ann),
        TsType::TsTypeOperator(ty) => schema_expr(&ty.type_ann),
        TsType::TsOptionalType(ty) => schema_expr(&ty.type_ann),
        TsType::TsRestType(ty) => schema_expr(&ty.type_ann),
        TsType::TsTypeRef(type_ref) => type_ref_schema(type_ref),
        _ => empty_schema(),
    }
}

fn keyword_schema(kind: TsKeywordTypeKind) -> Expr {
    match kind {
        TsKeywordTypeKind::TsStringKeyword => type_schema("string"),
        TsKeywordTypeKind::TsNumberKeyword => type_schema("number"),
        TsKeywordTypeKind::TsBooleanKeyword => type_schema("boolean"),
        TsKeywordTypeKind::TsBigIntKeyword => type_schema("integer"),
        TsKeywordTypeKind::TsNullKeyword => type_schema("null"),
        TsKeywordTypeKind::TsObjectKeyword => type_schema("object"),
        _ => empty_schema(),
    }
}

fn literal_schema(lit: &TsLit) -> Expr {
    match lit {
        TsLit::Str(value) => object(vec![
            prop("type", str_expr("string")),
            prop(
                "enum",
                array(vec![str_expr(value.value.as_str().unwrap_or_default())]),
            ),
        ]),
        TsLit::Number(value) => object(vec![
            prop("type", str_expr("number")),
            prop("enum", array(vec![number_expr(value.value)])),
        ]),
        TsLit::Bool(value) => object(vec![
            prop("type", str_expr("boolean")),
            prop("enum", array(vec![bool_expr(value.value)])),
        ]),
        _ => empty_schema(),
    }
}

fn union_schema(types: &[Box<TsType>]) -> Expr {
    let mut kind: Option<&'static str> = None;
    let mut values = Vec::new();
    for ty in types {
        let TsType::TsLitType(lit) = &**ty else {
            return empty_schema();
        };
        match &lit.lit {
            TsLit::Str(value) => {
                if kind.is_some_and(|kind| kind != "string") {
                    return empty_schema();
                }
                kind = Some("string");
                values.push(str_expr(value.value.as_str().unwrap_or_default()));
            }
            TsLit::Number(value) => {
                if kind.is_some_and(|kind| kind != "number") {
                    return empty_schema();
                }
                kind = Some("number");
                values.push(number_expr(value.value));
            }
            TsLit::Bool(value) => {
                if kind.is_some_and(|kind| kind != "boolean") {
                    return empty_schema();
                }
                kind = Some("boolean");
                values.push(bool_expr(value.value));
            }
            _ => return empty_schema(),
        }
    }
    match kind {
        Some(kind) => object(vec![
            prop("type", str_expr(kind)),
            prop("enum", array(values)),
        ]),
        None => empty_schema(),
    }
}

fn type_ref_schema(type_ref: &TsTypeRef) -> Expr {
    let name = type_ref_name(type_ref);
    if matches!(name.as_str(), "Array" | "ReadonlyArray") {
        if let Some(item) = type_ref
            .type_params
            .as_ref()
            .and_then(|params| params.params.first())
        {
            return object(vec![
                prop("type", str_expr("array")),
                prop("items", schema_expr(item)),
            ]);
        }
        return object(vec![
            prop("type", str_expr("array")),
            prop("items", empty_schema()),
        ]);
    }
    if name == "Record" {
        let value = type_ref
            .type_params
            .as_ref()
            .and_then(|params| params.params.get(1))
            .map(|ty| schema_expr(ty))
            .unwrap_or_else(empty_schema);
        return object(vec![
            prop("type", str_expr("object")),
            prop("additionalProperties", value),
        ]);
    }
    if name == "Date" {
        return object(vec![
            prop("type", str_expr("string")),
            prop("format", str_expr("date-time")),
        ]);
    }
    if matches!(
        name.as_str(),
        "String" | "Number" | "Boolean" | "BigInt" | "Symbol"
    ) {
        return empty_schema();
    }
    object(vec![prop("type", str_expr("object"))])
}

fn type_ref_name(type_ref: &TsTypeRef) -> String {
    #[allow(unreachable_patterns)]
    fn entity_name(name: &TsEntityName) -> String {
        match name {
            TsEntityName::Ident(ident) => ident.sym.to_string(),
            TsEntityName::TsQualifiedName(qualified) => {
                format!("{}.{}", entity_name(&qualified.left), qualified.right.sym)
            }
            _ => String::new(),
        }
    }
    entity_name(&type_ref.type_name)
}

fn docs_object_schema(docs: &IndexMap<String, ParamDoc>) -> Expr {
    let mut properties = Vec::new();
    let mut required = Vec::new();
    for (name, doc) in docs {
        let mut schema = doc
            .type_text
            .as_deref()
            .and_then(jsdoc_type_schema)
            .unwrap_or_else(empty_schema);
        add_description(&mut schema, &doc.description);
        properties.push(prop(name, schema));
        if !doc.optional {
            required.push(str_expr(name));
        }
    }
    let mut entries = vec![
        prop("type", str_expr("object")),
        prop("properties", object(properties)),
    ];
    if !required.is_empty() {
        entries.push(prop("required", array(required)));
    }
    object(entries)
}

fn object_schema(members: &[TsTypeElement], docs: &IndexMap<String, ParamDoc>) -> Expr {
    let mut properties = Vec::new();
    let mut required = Vec::new();
    for member in members {
        let TsTypeElement::TsPropertySignature(property) = member else {
            continue;
        };
        let Some(name) = prop_name(&property.key) else {
            continue;
        };
        let mut schema = property
            .type_ann
            .as_ref()
            .map(|ann| schema_expr(&ann.type_ann))
            .unwrap_or_else(empty_schema);
        if let Some(doc) = docs.get(&name) {
            add_description(&mut schema, &doc.description);
        }
        properties.push(prop(&name, schema));
        if !property.optional {
            required.push(str_expr(&name));
        }
    }
    let mut entries = vec![
        prop("type", str_expr("object")),
        prop("properties", object(properties)),
    ];
    if !required.is_empty() {
        entries.push(prop("required", array(required)));
    }
    object(entries)
}

fn prop_name(expr: &Expr) -> Option<String> {
    match expr {
        Expr::Ident(ident) => Some(ident.sym.to_string()),
        Expr::Lit(Lit::Str(value)) => Some(value.value.as_str().unwrap_or_default().to_string()),
        Expr::Lit(Lit::Num(value)) => Some(value.value.to_string()),
        _ => None,
    }
}

fn jsdoc_type_schema(type_text: &str) -> Option<Expr> {
    let type_text = type_text.trim().trim_end_matches('=').trim();
    if let Some(item) = type_text.strip_suffix("[]") {
        return Some(object(vec![
            prop("type", str_expr("array")),
            prop(
                "items",
                jsdoc_type_schema(item).unwrap_or_else(empty_schema),
            ),
        ]));
    }
    match type_text {
        "string" | "String" => Some(type_schema("string")),
        "number" | "Number" => Some(type_schema("number")),
        "integer" => Some(type_schema("integer")),
        "boolean" | "Boolean" => Some(type_schema("boolean")),
        _ => None,
    }
}

fn fill_decorator(decorator: &mut Decorator, generated: Generated) {
    let mut props = match &mut *decorator.expr {
        Expr::Call(call) => {
            if call.args.is_empty() {
                Vec::new()
            } else if call.args.len() == 1 {
                match &mut *call.args[0].expr {
                    Expr::Object(object) => std::mem::take(&mut object.props),
                    _ => return,
                }
            } else {
                return;
            }
        }
        Expr::Ident(_) => Vec::new(),
        Expr::Paren(paren) => match &mut *paren.expr {
            Expr::Ident(_) => Vec::new(),
            _ => return,
        },
        _ => return,
    };

    if let Some(description) = generated.description {
        if !has_key(&props, "description") {
            props.push(prop("description", str_expr(&description)));
        }
    }
    if let Some(schema) = generated.schema {
        if !has_key(&props, "inputSchema") {
            props.push(prop("inputSchema", schema));
        }
    }
    if let Some(parameters) = generated.parameters {
        if !has_key(&props, "parameters") {
            props.push(prop(
                "parameters",
                array(parameters.iter().map(|name| str_expr(name)).collect()),
            ));
        }
    }

    let value = object(props);
    match &mut *decorator.expr {
        Expr::Call(call) => {
            if call.args.is_empty() {
                call.args.push(ExprOrSpread {
                    spread: None,
                    expr: Box::new(value),
                });
            } else {
                *call.args[0].expr = value;
            }
        }
        Expr::Ident(ident) => {
            let callee = Expr::Ident(ident.clone());
            *decorator.expr = Expr::Call(CallExpr {
                span: decorator.span,
                ctxt: Default::default(),
                callee: Callee::Expr(Box::new(callee)),
                args: vec![ExprOrSpread {
                    spread: None,
                    expr: Box::new(value),
                }],
                type_args: None,
            });
        }
        Expr::Paren(paren) => {
            let Expr::Ident(ident) = &*paren.expr else {
                return;
            };
            let callee = Expr::Ident(ident.clone());
            *decorator.expr = Expr::Call(CallExpr {
                span: decorator.span,
                ctxt: Default::default(),
                callee: Callee::Expr(Box::new(callee)),
                args: vec![ExprOrSpread {
                    spread: None,
                    expr: Box::new(value),
                }],
                type_args: None,
            });
        }
        _ => {}
    }
}

fn has_key(props: &[PropOrSpread], key: &str) -> bool {
    props.iter().any(|prop| match prop {
        PropOrSpread::Prop(prop) => match &**prop {
            Prop::KeyValue(pair) => match &pair.key {
                PropName::Ident(ident) => ident.sym == key,
                PropName::Str(value) => value.value.as_str() == Some(key),
                PropName::Num(value) => value.value.to_string() == key,
                _ => false,
            },
            Prop::Shorthand(ident) => ident.sym == key,
            _ => false,
        },
        _ => false,
    })
}

fn add_description(schema: &mut Expr, description: &str) {
    if description.is_empty() {
        return;
    }
    if let Expr::Object(object) = schema {
        if !has_key(&object.props, "description") {
            object
                .props
                .push(prop("description", str_expr(description)));
        }
    }
}

fn empty_schema() -> Expr {
    object(Vec::new())
}

fn ensure_object_schema(mut schema: Expr) -> Expr {
    if let Expr::Object(object) = &mut schema {
        if !has_key(&object.props, "type") {
            object.props.insert(0, prop("type", str_expr("object")));
        }
        schema
    } else {
        object(vec![prop("type", str_expr("object"))])
    }
}

fn type_schema(kind: &str) -> Expr {
    object(vec![prop("type", str_expr(kind))])
}

fn str_expr(value: &str) -> Expr {
    Expr::Lit(Lit::Str(Str {
        span: DUMMY_SP,
        value: value.into(),
        raw: None,
    }))
}

fn number_expr(value: f64) -> Expr {
    Expr::Lit(Lit::Num(Number {
        span: DUMMY_SP,
        value,
        raw: None,
    }))
}

fn bool_expr(value: bool) -> Expr {
    Expr::Lit(Lit::Bool(Bool {
        span: DUMMY_SP,
        value,
    }))
}

fn prop(key: &str, value: Expr) -> PropOrSpread {
    PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
        key: PropName::Str(Str {
            span: DUMMY_SP,
            value: key.into(),
            raw: None,
        }),
        value: Box::new(value),
    })))
}

fn object(props: Vec<PropOrSpread>) -> Expr {
    Expr::Object(ObjectLit {
        span: DUMMY_SP,
        props,
    })
}

fn array(items: Vec<Expr>) -> Expr {
    Expr::Array(ArrayLit {
        span: DUMMY_SP,
        elems: items
            .into_iter()
            .map(|expr| {
                Some(ExprOrSpread {
                    spread: None,
                    expr: Box::new(expr),
                })
            })
            .collect(),
    })
}
