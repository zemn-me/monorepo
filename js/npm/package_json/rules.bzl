load("@aspect_rules_js//js:defs.bzl", "js_info_files")
load("//js:rules.bzl", "js_run_binary")

def package_json(name, targets, template, version, depSpec, bundle_metafile = None):
    """
    Generate a package.json for a given target.
    """
    query_expression = "deps(set(" + " ".join([str(Label("//" + native.package_name()).relative(target)) for target in targets]) + "), 1)"
    genquery_name = name + "_deps"
    native.genquery(
        name = genquery_name,
        scope = targets,
        expression = query_expression,
    )

    npm_sources = name + "_npm_sources"
    js_info_files(
        name = npm_sources,
        srcs = targets,
        include_npm_sources = True,
        include_sources = False,
        include_transitive_sources = False,
    )

    js_run_binary(
        name = name,
        tool = "//js/npm/package_json:gen_pkgjson_bin",
        srcs = [
            "//:package_json",
            genquery_name,
            npm_sources,
            "//js/npm/package_json:gen_pkgjson",
            template,
            version,
        ] + ([bundle_metafile] if bundle_metafile else []),
        args = [
            "--out",
            "../../../$(execpath package_new.json)",
            "--base",
            "../../../$(location //:package_json)",
            "--query",
            "../../../$(location " + genquery_name + ")",
            "--merge",
            "../../../$(location " + template + ")",
            "--version",
            "../../../$(location " + version + ")",
            "--package_name",
            native.package_name(),
            "--depOnlyOut",
            "../../../$(execpath " + depSpec + ")",
        ] + (["--metafile", "../../../$(execpath " + bundle_metafile + ")"] if bundle_metafile else []),
        outs = ["package_new.json", depSpec],
    )
