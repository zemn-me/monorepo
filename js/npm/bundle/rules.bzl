"""Build npm bundles from a TypeScript target's declared dependency graph."""

load("//js:rules.bzl", "js_run_binary")

_Entry = provider(fields = ["module", "source", "template", "version"])
_Entries = provider(fields = ["entries"])

def _entry_impl(ctx):
    return [_Entry(
        module = ctx.label.package + "/" + ctx.attr.module,
        source = ctx.label.package + "/" + ctx.attr.source,
        template = ctx.file.template,
        version = ctx.file.version,
    )]

npm_entry = rule(
    implementation = _entry_impl,
    attrs = {
        "module": attr.string(mandatory = True),
        "source": attr.string(mandatory = True),
        "template": attr.label(allow_single_file = True),
        "version": attr.label(allow_single_file = True),
    },
)

def _collect_entries(target, ctx):
    hints = getattr(ctx.rule.attr, "aspect_hints", [])
    deps = getattr(ctx.rule.attr, "deps", [])
    return [_Entries(entries = depset(
        [hint[_Entry] for hint in hints if _Entry in hint],
        transitive = [dep[_Entries].entries for dep in deps if _Entries in dep],
    ))]

_entries = aspect(implementation = _collect_entries, attr_aspects = ["deps"])

def _bundle_config_impl(ctx):
    files = []
    entries = {}
    reachable = depset(transitive = [src[_Entries].entries for src in ctx.attr.srcs])
    for entry in reachable.to_list():
        entries[entry.module] = [entry.source, entry.template.short_path, entry.version.short_path]
        files.extend([entry.template, entry.version])
    ctx.actions.write(ctx.outputs.out, json.encode(entries))
    return [DefaultInfo(files = depset(files + [ctx.outputs.out]))]

_bundle_config = rule(
    implementation = _bundle_config_impl,
    attrs = {
        "out": attr.output(mandatory = True),
        "srcs": attr.label_list(aspects = [_entries]),
    },
)

def npm_bundle(name, srcs, entry_point):
    config = name + "_config"
    _bundle_config(name = config, srcs = srcs, out = config + ".json")
    pkg = native.package_name()
    js_run_binary(
        name = name,
        tool = "//js/npm/bundle:bundle_bin",
        srcs = srcs + [":" + config, "//:tsconfig"],
        outs = ["bundle.js", "bundle.meta.json"],
        args = [pkg + "/" + entry_point, pkg + "/" + config + ".json", "$(rootpath //:tsconfig)"],
        mnemonic = "BundleNpmPackage",
    )
