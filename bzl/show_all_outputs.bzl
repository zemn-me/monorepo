"""Format Bazel cquery results by output group."""

def format(target):
    """List the files produced by a configured target.

    Args:
        target: Target supplied by cquery.

    Returns:
        One line per output group and file path.
    """
    provider_map = providers(target)
    output_group_info = provider_map["OutputGroupInfo"]

    # Look at the attributes of the provider. Visit the depsets.
    ret = []
    for attr in dir(output_group_info):
        if attr.startswith("_"):
            continue
        attr_value = getattr(output_group_info, attr)
        if type(attr_value) == "depset":
            for file in attr_value.to_list():
                ret.append("%s: %s" % (attr, file.path))
    return "\n".join(ret)
