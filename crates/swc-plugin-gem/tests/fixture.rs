use std::path::PathBuf;

use swc_common::Mark;
use swc_core::ecma::transforms::base::resolver;
use swc_core::ecma::transforms::testing::{test_fixture, FixtureTestConfig};
use swc_ecma_parser::{Syntax, TsSyntax};
use swc_ecma_visit::visit_mut_pass;
use swc_plugin_gem::*;
use testing::fixture;

fn get_syntax() -> Syntax {
    Syntax::Typescript(TsSyntax {
        decorators: true,
        ..TsSyntax::default()
    })
}

#[fixture("tests/fixture/auto-import/**/input.ts")]
fn fixture_auto_import(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");

    test_fixture(
        get_syntax(),
        &|_| {
            let unresolved = Mark::new();
            (
                resolver(unresolved, Mark::new(), true),
                visit_mut_pass(import_transform(
                    unresolved,
                    AutoImport::CustomContent(AutoImportContent {
                        extends: Some("gem".to_string()),
                        members: Some(
                            vec![(
                                "test".to_string(),
                                vec![MemberOrMemberAs::MemberAs([
                                    "name".to_string(),
                                    "alias".to_string(),
                                ])],
                            )]
                            .into_iter()
                            .collect(),
                        ),
                        ..Default::default()
                    }),
                    AutoImportDts::Src(false),
                    None,
                )),
            )
        },
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/agent-tool/**/input.ts")]
fn fixture_agent_tool(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");

    test_fixture(
        get_syntax(),
        &|tester| visit_mut_pass(agent_tool_transform(tester.comments.clone())),
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/memo/input.ts")]
fn fixture_memo(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");

    test_fixture(
        get_syntax(),
        &|_| visit_mut_pass(memo_transform()),
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/style-minify/input.ts")]
fn fixture_style_minify(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");

    test_fixture(
        get_syntax(),
        &|_| visit_mut_pass(style_minify_transform()),
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/html-minify/input.ts")]
fn fixture_html_minify(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");

    test_fixture(
        get_syntax(),
        &|_| visit_mut_pass(html_minify_transform()),
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/selector/input.ts")]
fn fixture_selector(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");

    test_fixture(
        get_syntax(),
        &|_| visit_mut_pass(selector_transform()),
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/path/input.ts")]
fn fixture_path(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");

    test_fixture(
        get_syntax(),
        &|_| {
            visit_mut_pass(path_transform(Some(
                "tests/fixture/path/input.ts".to_string(),
            )))
        },
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/preload/**/input.ts")]
fn fixture_preload(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");
    let server = input.to_string_lossy().contains("server");

    test_fixture(
        get_syntax(),
        &|_| visit_mut_pass(preload_transform(server)),
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/hmr/**/input.ts")]
fn fixture_hmr(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");
    let target = if input.to_string_lossy().contains("import-meta-hot") {
        HmrTarget::ImportMetaHot
    } else {
        HmrTarget::WebpackHot
    };

    test_fixture(
        get_syntax(),
        &move |_| visit_mut_pass(hmr_transform(Some("reactive.js".to_string()), target)),
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/ssr/key/input.ts")]
fn fixture_ssr_key(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");

    test_fixture(
        get_syntax(),
        &|_| {
            visit_mut_pass(ssr_transform(
                Some("reactive.js".to_string()),
                SsrTarget::Server,
            ))
        },
        &input,
        &output,
        Default::default(),
    );
}

#[fixture("tests/fixture/ssr/element*/input.ts")]
#[fixture("tests/fixture/ssr/error*/input.ts")]
fn fixture_server(input: PathBuf) {
    let output = input.parent().unwrap().join("output.ts");
    let path = input.to_string_lossy();
    let target = if path.contains("lazy-chunk") {
        SsrTarget::LazyChunk
    } else if path.contains("-server") {
        SsrTarget::Server
    } else {
        SsrTarget::Client
    };

    test_fixture(
        get_syntax(),
        &move |_| {
            visit_mut_pass(ssr_transform(
                Some("/src/elements/input.ts".to_string()),
                target,
            ))
        },
        &input,
        &output,
        FixtureTestConfig {
            allow_error: path.contains("error"),
            ..Default::default()
        },
    );
}
