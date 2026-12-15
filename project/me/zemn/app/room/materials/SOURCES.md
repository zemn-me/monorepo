The carpet is cropped from [The Metropolitan Museum of Art, object 446642](https://www.metmuseum.org/art/collection/search/446642).

The build generates the wood, floorboards, plaster and leather from tools/surfaces.py. The renderer captures the room from the sash to produce the glass reflection.

The terrestrial globe uses the public-domain [Natural Earth 1:110m land polygons](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_land.geojson).

The window hangings, floor globe and correspondence furniture draw on the National Trust’s [photograph of Kipling’s study at Bateman’s](https://www.nationaltrust.org.uk/visit/sussex/batemans/visiting-the-house-at-batemans).

Regional weather uses the 1980–2016 Köppen–Geiger classification of Beck et al. (2018). The build samples the 0.083° grid at IANA time-zone locations. Ocean and unclassified cells use the room’s latitude-based baseline. [Dataset and legend](https://doi.org/10.6084/m9.figshare.6396959) · [Methods](https://doi.org/10.1038/sdata.2018.214).

### Sound levels

The mixer uses a virtual one-metre direct-field reference. The heat pump follows the FTXM25A cooling specification of 19, 25 and 41 dBA on silent, low and high. These are manufacturer ratings under test conditions. A walking study reports 45–52 dBA for its footstep stimuli. The study floorboards target 50 dBA and the rug 36 dBA. [Daikin catalogue](https://catalogues.daikin.eu/flipbooks/EN/Air_conditioning/Split/42/) · [Walking-pace study](https://www.sciencedirect.com/science/article/abs/pii/S0003682X16302250)

The remaining values are design estimates for these particular objects. A cased clock targets 28 dBA per tick. At moderate wetness the sash targets 36 dBA and each masonry patch 25 dBA before wind exposure. BRE measured 52 dBA sound intensity from one glazed roof element under artificial heavy rain. Pane inclination, receiving-room absorption and exposed area affect the resulting indoor pressure. The vertical sash and masonry estimates account for that difference. [Typical ticking-watch comparison](https://www.tuckerga.gov/wp-content/uploads/2024/08/Tucker-Sound-Mitigation-Report.pdf#page=8) · [BRE rain tests and conversion method](https://files.bregroup.com/bre-co-uk-file-library-copy/filelibrary/rpts/IP02_06_Rain_noise.pdf)

For a single reader, the estimates are 34 dBA for a page turn, 35 for lifting a 140 g book and 47 for setting it down. A reference drawer slides at 39, reaches its opening stop at 45 and closes at 51. The wall switch targets 38 and the pull chain 40. Fingertip contacts span 19 on upholstery to 44 on metal. Classroom measurements include handling a book, turning pages and clicking a pen. Filing-cabinet measurements show a sharper impact at closure. Neither experiment provides isolated one-metre levels for this study’s furniture. [Classroom activities, figure 6.13](https://discovery.ucl.ac.uk/id/eprint/10128487/1/Publicversion-2020-MassonnieJ-phdBBK.pdf#page=237) · [Drawer measurements, figure 8.12](https://theses.gla.ac.uk/3769/1/2012robertsonphd.pdf#page=197)

The mixer trims were derived from 32 synthesized examples per reference condition at 24 kHz. The meter applied the A-weighting frequency response and measured the loudest 125 ms RMS window for each transient, or whole-buffer RMS for steady sounds. Fixed gains based on the median preserve variation between events. The 82 dB virtual full-scale reference provides digital headroom. Listener position, reflections, playback hardware and the user's volume setting determine the final listening level.
