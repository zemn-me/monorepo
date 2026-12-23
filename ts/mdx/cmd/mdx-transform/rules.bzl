"""Compile MDX into JavaScript, source maps and typed metadata modules."""

load("@aspect_bazel_lib//lib:copy_file.bzl", "copy_file")
load("@aspect_rules_js//js:defs.bzl", "js_library", "js_run_binary")
load("@bazel_skylib//lib:paths.bzl", "paths")
load("@bazel_skylib//rules:write_file.bzl", "write_file")

aspect_js_normalization_path = "../../../"

def mdx_to_js(name = None, deps = [], assets = [], srcs = [], **kwargs):
    """Compile articles and expose metadata separately for lazy loading.

    Args:
        name: JavaScript library target.
        deps: Additional libraries imported by the compiled modules.
        assets: Files referenced by the articles.
        srcs: MDX files to compile.
        **kwargs: Additional js_library attributes.
    """
    input_files = srcs
    input_file_args = [["--input", aspect_js_normalization_path + "$(location " + s + ")"] for s in input_files]

    js_files = [paths.replace_extension(src, ".js") for src in srcs]

    js_file_args = [["--output-js", aspect_js_normalization_path + "$(location " + s + ")"] for s in js_files]

    sourcemap_files = [fn + ".mdx.map" for fn in js_files]
    sourcemap_file_args = [["--output-map", aspect_js_normalization_path + "$(location " + s + ")"] for s in sourcemap_files]

    outs = js_files + sourcemap_files
    args_deep = input_file_args + sourcemap_file_args + js_file_args

    args = [item for sublist in args_deep for item in sublist]
    js_run_binary(
        name = name + "_gen_js",
        srcs = srcs,
        tool = "//ts/mdx/cmd/mdx-transform",
        outs = outs,
        args = args,
    )

    d_ts_files = [paths.replace_extension(src, ".d.ts") for src in js_files]
    d_ts_rule_tags = [name + "_copy_d_ts_" + src for src in js_files]

    for d_ts_file, d_ts_rule_tag in zip(d_ts_files, d_ts_rule_tags):
        copy_file(
            name = d_ts_rule_tag,
            src = "//ts/mdx/cmd/mdx-transform:mdx_file.d.ts",
            out = d_ts_file,
        )

    # Timeline consumers need synchronous frontmatter and an on-demand article body.
    # Derive both imports from the same compiled MDX path.
    metadata_files = []
    for js_file in js_files:
        module = "./" + paths.basename(js_file)
        for extension, loader in [
            (".js", "export const loadArticle = () => import(%s);" % repr(module)),
            (".d.ts", "export declare const loadArticle: () => Promise<typeof import(%s)>;" % repr(module)),
        ]:
            out = paths.replace_extension(js_file, ".metadata" + extension)
            write_file(
                name = name + "_write_" + out,
                out = out,
                content = [
                    "export { frontmatter } from %s;" % repr(module),
                    loader,
                    "",
                ],
            )
            metadata_files.append(out)

    native.filegroup(
        name = name + "_sources",
        srcs = outs + d_ts_rule_tags + metadata_files,
    )

    js_library(
        name = name,
        deps = deps + [
            "//:node_modules/react",
            "//:node_modules/@types/react",
        ],
        srcs = [name + "_sources"] + assets,
        **kwargs
    )
