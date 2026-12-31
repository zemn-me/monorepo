"""Build npm bundles from a TypeScript target's declared dependency graph."""

load("@aspect_rules_js//js:providers.bzl", "JsInfo")
load("//js:rules.bzl", "js_run_binary")

_EntryInfo = provider("An npm entry point and the inputs to its package manifest.", fields = ["module", "source", "template", "version"])
_EntriesInfo = provider("Transitive npm entry points reachable from a project.", fields = ["entries", "sources"])

def _entry_impl(ctx):
    return [_EntryInfo(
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

def _project_entries_impl(ctx):
    return [_EntriesInfo(entries = depset([entry[_EntryInfo] for entry in ctx.attr.entries]), sources = depset())]

_project_entries = rule(
    implementation = _project_entries_impl,
    attrs = {"entries": attr.label_list(providers = [_EntryInfo])},
)

def _npm_project_hint_impl(name, visibility, project):
    # npm_pkg may appear after ts_project in BUILD. Finalizers see both
    # declarations and can match the bundle's actual srcs without a naming convention.
    entries = [
        config["entry"]
        for config in native.existing_rules().values()
        if config["kind"] == "_bundle_config" and ":" + project in config["srcs"]
    ]
    _project_entries(name = name, entries = entries, visibility = visibility)

npm_project_hint = macro(
    implementation = _npm_project_hint_impl,
    attrs = {"project": attr.string(mandatory = True, configurable = False)},
    finalizer = True,
)

def _collect_entries(target, ctx):
    hints = getattr(ctx.rule.attr, "aspect_hints", [])
    deps = getattr(ctx.rule.attr, "deps", [])
    inputs = [node[_EntriesInfo] for node in hints + deps if _EntriesInfo in node]

    # Reuse rules_ts copies in the output tree, including generated sources.
    sources = []
    if hints and hasattr(target[OutputGroupInfo], "_action_inputs"):
        paths = {file.short_path: True for file in ctx.rule.files.srcs if file.extension in ["ts", "tsx"]}
        sources = [file for file in target[OutputGroupInfo]._action_inputs.to_list() if file.short_path in paths]
    return [_EntriesInfo(
        entries = depset(transitive = [info.entries for info in inputs]),
        sources = depset(sources, transitive = [info.sources for info in inputs]),
    )]

_entries = aspect(implementation = _collect_entries, attr_aspects = ["deps"])

def _bundle_config_impl(ctx):
    files = []
    entries = {}
    reachable = depset(transitive = [src[_EntriesInfo].entries for src in ctx.attr.srcs])
    for entry in reachable.to_list():
        entries[entry.module] = [entry.source, entry.template.short_path, entry.version.short_path]
        files.extend([entry.template, entry.version])
    modules = [
        file.short_path
        for src in ctx.attr.srcs
        for file in src[JsInfo].sources.to_list()
        if file.extension == "js" and file.owner.package == ctx.label.package
    ]
    sources = depset(transitive = [src[_EntriesInfo].sources for src in ctx.attr.srcs]).to_list()
    files.extend(sources)
    ctx.actions.write(ctx.outputs.out, json.encode({
        "entries": entries,
        "modules": modules,
        "sources": {file.short_path.rsplit(".", 1)[0] + ".js": file.short_path for file in sources},
    }))
    return [DefaultInfo(files = depset(
        files + [ctx.outputs.out],
        transitive = [src[JsInfo].npm_sources for src in ctx.attr.srcs],
    ))]

_bundle_config = rule(
    implementation = _bundle_config_impl,
    attrs = {
        "entry": attr.label(providers = [_EntryInfo], mandatory = True),
        "out": attr.output(mandatory = True),
        "srcs": attr.label_list(aspects = [_entries]),
    },
)

def _closure_impl(ctx):
    annotations = ctx.file.annotations
    graph = ctx.file.graph
    adapter = ctx.executable._adapter
    compiler = ctx.file._compiler
    inputs = ctx.actions.declare_file("closure.inputs.json")
    externs = ctx.actions.declare_file("closure.externs.js")
    link = ctx.actions.declare_file("closure.link.json")
    compiled = ctx.actions.declare_file("closure.output.json")
    output = ctx.actions.declare_file("closure.esm.json")
    ctx.actions.run(
        executable = adapter,
        inputs = [annotations, graph],
        outputs = [inputs, externs, link],
        arguments = ["prepare", graph.path, annotations.path + "/modules", inputs.path, externs.path, link.path],
        mnemonic = "PrepareClosureModules",
    )

    # Closure's JSON protocol uses stdin and stdout. Redirect files directly
    # so neither Node nor the ESM adapter buffers the compiler process.
    executable = compiler.path + ("/compiler.exe" if compiler.basename.endswith("-windows") else "/compiler")
    ctx.actions.run_shell(
        inputs = [inputs, externs, compiler],
        outputs = [compiled],
        arguments = [executable, inputs.path, externs.path, compiled.path],
        command = """
if [ ! -s "$2" ]; then
    echo '[]' > "$4"
    exit 0
fi
exec "$1" --compilation_level=ADVANCED --use_types_for_optimization=true \\
    --dependency_mode=PRUNE --entry_point=./entry.js --language_out=ECMASCRIPT_NEXT \\
    --rewrite_polyfills=false --json_streams=BOTH --source_map_include_content \\
    --apply_input_source_maps --create_source_map=out.js.map --externs "$3" < "$2" > "$4"
""",
        mnemonic = "ClosureAdvanced",
    )
    ctx.actions.run(
        executable = adapter,
        inputs = [link, compiled],
        outputs = [output],
        arguments = ["restore", link.path, compiled.path, output.path],
        mnemonic = "RestoreClosureExports",
    )
    return [
        DefaultInfo(files = depset([output])),
        OutputGroupInfo(closure_inputs = depset([inputs, externs]), closure_output = depset([compiled])),
    ]

_closure = rule(
    implementation = _closure_impl,
    attrs = {
        "annotations": attr.label(allow_single_file = True, mandatory = True),
        "graph": attr.label(allow_single_file = True, mandatory = True),
        "_adapter": attr.label(default = "//js/npm/bundle/rust:closure_harness", executable = True, cfg = "exec"),
        "_compiler": attr.label(default = "//js/npm/bundle:closure_compiler", allow_single_file = True, cfg = "exec"),
    },
)

def _annotate(name, inputs, manifest):
    js_run_binary(
        name = name,
        tool = "//js/npm/bundle:annotate_bin",
        srcs = inputs,
        out_dirs = ["annotated"],
        args = [manifest, "$(rootpath //:tsconfig)", native.package_name() + "/annotated"],
        mnemonic = "AnnotateTypeScript",
    )

def _pipeline(inputs, manifest, tool, args):
    _annotate("annotated_js", inputs, manifest)
    js_run_binary(
        name = "closure_graph",
        tool = tool,
        srcs = inputs + [":annotated_js"],
        outs = ["closure.graph.json"],
        args = args + ["$(rootpath :annotated_js)", native.package_name() + "/closure.graph.json"],
        mnemonic = "ResolveClosureGraph",
    )
    _closure(name = "closure_advanced", annotations = ":annotated_js", graph = ":closure_graph")

def npm_bundle(name, srcs, entry_point, entry):
    config = name + "_config"
    _bundle_config(name = config, srcs = srcs, entry = entry, out = config + ".json")
    bundle_from_config(name, [":" + config], entry_point, config + ".json")

def bundle_from_config(name, srcs, entry_point, config):
    """Build a package from its entry and module manifest.

    Args:
        name: Target producing the bundled ESM.
        srcs: Manifest and files it references.
        entry_point: Public JS entry relative to the package.
        config: Path to the manifest in this package.
    """
    pkg = native.package_name()
    manifest = pkg + "/" + config
    args = [pkg + "/" + entry_point, manifest, "$(rootpath //:tsconfig)"]
    inputs = srcs + ["//:tsconfig"]
    tool = "//js/npm/bundle:bundle_bin"
    _pipeline(inputs, manifest, tool, args)
    js_run_binary(
        name = name,
        tool = tool,
        srcs = inputs + [":closure_advanced"],
        outs = ["bundle.meta.json"],
        out_dirs = ["bundled"],
        args = args + ["$(rootpath :closure_advanced)"],
        mnemonic = "BundleNpmPackage",
    )

def _remix_inputs_impl(ctx):
    projects = [src for src in ctx.attr.srcs if JsInfo in src]
    sources = depset(transitive = [src[_EntriesInfo].sources for src in projects]).to_list()

    # Include declaration-only libraries (CSS modules, OpenAPI clients and
    # ambient types) without triggering a separate declaration emit per module.
    emitted = {file.short_path.rsplit(".", 1)[0] + ".d.ts": True for file in sources}
    types = depset(transitive = [src[JsInfo].transitive_types for src in projects])
    declarations = [
        file
        for file in types.to_list()
        if file.short_path.endswith(".d.ts") and file.short_path not in emitted and not file.short_path.startswith("node_modules/")
    ]
    ctx.actions.write(ctx.outputs.out, json.encode([file.short_path for file in sources + declarations]))
    return [DefaultInfo(files = depset(
        [ctx.outputs.out] + sources + declarations,
        transitive = [src[JsInfo].npm_sources for src in projects] + [src[JsInfo].transitive_sources for src in projects],
    ))]

_remix_inputs = rule(
    implementation = _remix_inputs_impl,
    attrs = {
        "out": attr.output(mandatory = True),
        "srcs": attr.label_list(aspects = [_entries]),
    },
)

def remix_emit(name, srcs):
    """Emit typed JS and maps before React Router builds its client and SSR graphs."""
    _remix_inputs(name = "typed_inputs", srcs = srcs, out = "typed_inputs.json")
    _annotate(name, [":typed_inputs", "//:tsconfig"], native.package_name() + "/typed_inputs.json")

def _remix_tools_impl(ctx):
    compiler = ctx.file._compiler
    adapter = ctx.executable._adapter
    manifest = ctx.actions.declare_file("remix_tools.json")
    ctx.actions.write(manifest, json.encode({
        "adapter": adapter.short_path,
        "compiler": compiler.short_path + ("/compiler.exe" if compiler.basename.endswith("-windows") else "/compiler"),
    }))
    return [DefaultInfo(files = depset([manifest, compiler, adapter]))]

# Data of the build tool follows the execution platform. Integration servers
# build on startup, so their tools must instead run on the test platform.
remix_tools = rule(
    implementation = _remix_tools_impl,
    attrs = {
        "_adapter": attr.label(default = "//js/npm/bundle/rust:closure_harness", executable = True, cfg = "target"),
        "_compiler": attr.label(default = ":closure_compiler", allow_single_file = True),
    },
)
