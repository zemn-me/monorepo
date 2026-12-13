import json
import sys
import tarfile
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import url2pathname

from jsonschema import ValidationError
from jsonschema.validators import validator_for
from referencing import Registry, Resource
from referencing.exceptions import NoSuchResource
from referencing.jsonschema import DRAFT7


def validate(document, base_uri, store):
    def retrieve(uri):
        url = urlsplit(uri)
        if url.scheme == "file" and not url.netloc:
            path = Path(url2pathname(url.path))
        elif url.hostname in {"json.schemastore.org", "www.schemastore.org"}:
            name = url.path.removeprefix("/")
            if not name or "/" in name or name in {".", ".."}:
                raise NoSuchResource(ref=uri)
            path = store / (name if name.endswith(".json") else name + ".json")
        else:
            raise NoSuchResource(ref=uri)
        return Resource.from_contents(json.loads(path.read_bytes()), default_specification=DRAFT7)

    if not isinstance(document, dict) or not isinstance(document.get("$schema"), str) or not document["$schema"]:
        raise ValueError("expected a nonempty $schema URI")
    uri = urljoin(base_uri, document["$schema"])
    registry = Registry(retrieve=retrieve)
    schema = registry.resolver().lookup(uri).contents
    validator = validator_for(schema)
    # Start at the declared URI so relative references in the schema resolve there.
    validator({"$ref": uri}, registry=registry, format_checker=validator.FORMAT_CHECKER).validate(document)


if __name__ == "__main__":
    source = Path(sys.argv[1])
    store = Path(sys.argv[2]).parent
    if len(sys.argv) == 4:
        member = sys.argv[3]
        with tarfile.open(source) as archive:
            document = json.load(archive.extractfile(member))
        label = f"{source}/{member}"
    else:
        document = json.loads(source.read_bytes())
        label = str(source)
    try:
        validate(document, Path(label).absolute().as_uri(), store)
    except ValueError as error:
        sys.exit(f"{label}: {error}")
    except ValidationError as error:
        sys.exit(f"{label} at {error.json_path}: {error.message}")
