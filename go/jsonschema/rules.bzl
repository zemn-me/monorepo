"Generate go types from json schema."

def jsonschema_gen(name, src, package = None, outs = None):
    """
    Generate Go types for a given JSON schema.

    Args:
        name: Name of the code generation target.
        src: the target JSON schema.
        package: the Go package name (defaults to same as name arg)
        outs: Single output file, defaulting to [name + ".go"].
    """
    if package == None:
        package = name
    if outs == None:
        outs = [name + ".go"]
    native.genrule(
        name = name,
        tools = [
            "@com_github_a_h_generate//cmd/schema-generate:schema-generate",
            "//bin/host/gofmt",
        ],
        srcs = [
            src,
        ],
        cmd = """
$(execpath @com_github_a_h_generate//cmd/schema-generate:schema-generate) \\
    -i "$<" -o "$@" -p \"""" + package + """\"
        $(execpath //bin/host/gofmt) -w -s "$@"
        """,
        outs = outs,
    )
