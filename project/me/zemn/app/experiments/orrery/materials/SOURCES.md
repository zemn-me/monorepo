The carpet is cropped from [The Metropolitan Museum of Art, object 446642](https://www.metmuseum.org/art/collection/search/446642). The six landscape photographs are the [Bridge2 cubemap distributed with Three.js](https://github.com/mrdoob/three.js/tree/r173/examples/textures/cube/Bridge2).

The build generates the wood, floorboards, plaster and leather from tools/surfaces.py. The renderer captures the room from the sash to produce the glass reflection.

The terrestrial globe uses the public-domain [Natural Earth 1:110m land polygons](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_land.geojson).

The window hangings, floor globe and correspondence furniture draw on the National Trust’s [photograph of Kipling’s study at Bateman’s](https://www.nationaltrust.org.uk/visit/sussex/batemans/visiting-the-house-at-batemans).

Regional weather uses the 1980–2016 Köppen–Geiger classification of Beck et al. (2018). The build samples the 0.083° grid at IANA time-zone locations. Ocean and unclassified cells use the room’s latitude-based baseline. [Dataset and legend](https://doi.org/10.6084/m9.figshare.6396959) · [Methods](https://doi.org/10.1038/sdata.2018.214).
