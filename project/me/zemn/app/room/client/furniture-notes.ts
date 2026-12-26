const batemans = {
	label: 'National Trust · Bateman’s',
	href: 'https://www.nationaltrust.org.uk/visit/sussex/batemans/visiting-the-house-at-batemans',
};

type Translation = readonly [english: string, chinese: string];
interface FurnitureNote {
	title: Translation;
	provenance: Translation;
	use: Translation;
	reference?: { label: string; href: string };
	useReference?: { label: string; href: string };
	includes?: readonly FurnitureKind[];
}

const furnitureNotes = {
	gallery: {
		title: ['The photographic group', '成组挂置的摄影作品'],
		provenance: ['The grouping takes its cue from Gustave Moreau’s Paris apartment, where photographs and prints hang together above the furniture. Here the two Kenwood views are mounted as a pair on either side of the Devon landscape.', '这组作品的陈设取意于古斯塔夫·莫罗在巴黎的公寓，那里将照片与版画成组挂在家具上方。两幅肯伍德景致采用成对装裱，分列德文风景照两侧。'],
		use: ['The fine gilt lines lead the eye into the smaller photographs. The hanging cords reach the picture rail, and the switch by the door controls the picture lights.', '细金线将视线引向两幅较小的照片。挂绳连接画轨，门旁的开关控制画灯。'],
		reference: { label: 'Musée Gustave Moreau', href: 'https://musee-moreau.fr/en/gustave-moreaus-apartment' },
	},
	casements: {
		title: ['The mullioned casements', '石中梃平开窗'],
		provenance: ['At Bateman’s in Burwash, stone mullions divide the casements into groups of three, four or five lights. The plate shows the four lights over the writing desk. The wider opening beside the chart table takes five.', '在伯沃什的贝特曼庄园，石中梃将平开窗分为三扇、四扇或五扇一组。图中为书桌前的四扇窗。绘图桌旁的窗洞较宽，共设五扇。'],
		use: ['The thick uprights are stone. The thin strips crossing each light are lead. Open a light by its iron frame and the lead grid swings out with it.', '粗壮的竖梃为石制，分隔每扇窗上小块玻璃的细条为铅制。触碰铁框将窗扇向外推开，铅条格也随之转动。'],
		reference: { label: 'Historic England · 1044063', href: 'https://historicengland.org.uk/listing/the-list/list-entry/1044063' },
	},
	wainscot: {
		title: ['The painted wainscot', '漆饰护墙板'],
		provenance: ['Philip Webb’s dining room at Standen in Sussex supplied the example for the painted panelling. Here a single row fits below the window sills. The plate shows the short run between the doorway and the chimney breast.', '萨塞克斯郡斯坦登宅邸由菲利普·韦布设计，餐厅的彩漆墙板是本室护墙板的范例。窗台下只容一排。图中为门框与烟囱凸墙之间的一段。'],
		use: ['Follow the rounded moulding round a panel. It turns a mitred corner and steps back to the flat field. The heavier skirting along the floor projects beyond the upright stiles.', '沿着板芯四周的圆凸线脚看去，线脚在角部斜接，向内退至平坦的板芯。地板边缘较厚的踢脚板凸出竖框。'],
		reference: { label: 'National Trust · Standen', href: 'https://www.nationaltrust.org.uk/visit/sussex/standen-house-and-garden/the-house-at-standen' },
	},
	door: {
		title: ['The four-panel door', '四格镶板门'],
		provenance: ['Bassetlaw District Council illustrates a Victorian four-panel door on Blyth Road, Worksop, in figure 6.69 of its conservation guide. Its upper pair is glazed. The study door uses the same arrangement with four solid timber panels raised above bevelled shoulders.', '巴塞特劳区议会的建筑保护指南图6.69收录了沃克索普布莱斯路上一扇维多利亚时期的四格门。原门上方两格镶玻璃。书房门沿用四格布局，各格均为斜边凸芯木板。'],
		use: ['The broad middle rail separates the two pairs of panels. Look for the faceted glass knob on its brass rose. Its grip follows the octagonal knob in Yale’s 1917 catalogue, page 194. Select the door to leave the study.', '宽横档将上下两排门板隔开。黄铜底座上的切面玻璃球形把手参考了耶鲁公司1917年目录第194页的八角形把手。点选房门即可离开书房。'],
		useReference: { label: 'Yale · 1917, p. 194', href: 'https://s3.amazonaws.com/s3-absupply-net/pdf/yale-product-catalog-1917.pdf#page=190' },
		reference: { label: 'Bassetlaw · fig. 6.69', href: 'https://www.bassetlaw.gov.uk/media/1102/listed-buildings-conservation-areas-and-other-heritage-assets-guide-oct-2013-update.pdf#page=43' },
	},
	mantel: {
		title: ['The tiled mantel', '嵌砖壁炉架'],
		provenance: ['Henry Tooth’s mantel in Middlesbrough combines mahogany and walnut with tiles from his Linthorpe Pottery, about 1879–82. The study surround pairs a dark oak shelf with two narrow strips of green tile. A single flowering sprig repeats in relief on each tile.', '约1879至1882年，米德尔斯堡的亨利·图思将桃花心木、胡桃木与自家林索普陶厂的瓷砖组合成壁炉架。书房壁炉架以深色橡木搁板配两道窄窄的绿釉砖，每块砖上均有一枝浮雕花枝。'],
		use: ['The pewter chamberstick at the settle end has a loop handle and a dished wax tray. Its profile follows a nineteenth-century light at Moseley Old Hall.', '靠近长椅的那端搁着一只白镴烛台，配有环柄和承蜡盘，造型参考莫斯利老宅收藏的十九世纪烛台。'],
		useReference: { label: 'National Trust · 477322.1', href: 'https://www.nationaltrustcollections.org.uk/object/477322.1' },
		reference: { label: 'Tees Valley Museums · Henry Tooth', href: 'https://teesvalleymuseums.org/theme/victorian-homes/view-object/victorian-fireplace-2' },
	},
	clock: {
		title: ['The longcase clock', '落地摆钟'],
		provenance: ['The glazed trunk and brass weights recall the circa-1900 J. Smith and Sons longcase clock in the National Trust collection. The enamel dial follows an Edwardian example recorded by Worboys Antiques, reference 212758. The eye beneath the hands comes from the website.', '玻璃柜门和黄铜重锤参考约1900年的英国落地摆钟。珐琅表盘参考 Worboys Antiques 编号212758的爱德华时期实例。指针下方的眼睛取自网站标志。'],
		use: ['Read the local hour against the Roman numerals and the minutes at the outer track. Click or tap the brass catch to swing the glazed hood away from the hands. Open the lower catch to see the weights and the pendulum beating seconds.', '罗马数字表示当地小时，外圈刻度指示分钟。点选黄铜搭扣可打开表盘玻璃门。打开下柜搭扣，可见重锤和每秒一拍的钟摆。'],
		reference: { label: 'National Trust · J. Smith and Sons', href: 'https://www.nationaltrustcollections.org.uk/object/902584' },
	},
	settle: {
		title: ['The fireside settle', '炉旁长椅'],
		provenance: ['The oak seat is fitted to the recess beside the chimney breast. A loose claret cushion woven with willow sprigs fits between the armrests.', '橡木座椅依烟囱凸墙旁的壁龛而设，酒红色柳枝纹软垫恰好嵌在两侧扶手之间。'],
		use: ['Sit on the cushion. Four tufting stitches hold the filling in place.', '点选坐垫即可落座。四处绗缝固定着垫芯。'],
	},
	highgate: {
		title: ['View of Highgate from Hampstead Heath at Night', '夜间从汉普斯特德荒野眺望海格特'],
		provenance: ['Photograph by Thomas Neil James Shadwell. Its title and credit are recorded in the original photograph used as the site’s wallpaper.', '托马斯·尼尔·詹姆斯·沙德韦尔摄。标题及作者署名取自网站壁纸原图所附的信息。'],
		use: ['The night view hangs above the mantel in a ruled mount with a brass title plate.', '这幅夜景照片悬在壁炉台的烛光上方，衬卡带有细金线，下缘嵌有黄铜题签。'],
		reference: { label: 'Zemn.me · Highgate', href: 'https://zemn.me/wallpaper.jpg' },
	},
	highgateCat: {
		title: ['Highgate Cemetery, Cat, Reclining', '海格特公墓里的卧猫'],
		provenance: ['Photographed by zemnmez at Highgate Cemetery.', 'zemnmez 摄于海格特公墓。'],
		use: ['This companion to the Highgate night view hangs on the return wall to the left as you enter the study.', '这张照片挂在进入书房时左手边的墙上，与海格特夜景相伴。'],
		reference: { label: 'zemnmez · Flickr', href: 'https://www.flickr.com/photos/zemnmez/14425518739/' },
	},
	anniversaryPlate: {
		title: ['The anniversary plate', '十周年纪念盘'],
		provenance: ['The owner’s commemorative plate marks ten years of research at OpenAI. A dark blue knot and two lines of lettering sit inside the rolled rim.', '这只纪念盘为主人收藏，纪念 OpenAI 十年的研究历程。圆唇内侧饰有深蓝色绳结和两行弧形文字。'],
		use: ['Four brass clips grip the rim. A wire loop on the back carries the weight to the picture rail above the switches.', '四枚黄铜夹扣住盘沿。盘背的金属环通过挂绳将盘子悬在开关上方的挂画轨道上。'],
	},
	sideTable: {
		title: ['The cricket table', '三足圆几'],
		provenance: ['The cricket table at Plas yn Rhiw, made about 1750–90, has a round top on three legs. This smaller version stands beside the sofa.', '普拉斯恩里乌庄园收藏的三足圆几制于约1750至1790年。沙发旁的小几沿用三足圆面的形制。'],
		use: ['The clear top is within reach of the sofa arm.', '几面留空，从沙发扶手旁伸手可及。'],
		reference: { label: 'National Trust · 647974', href: 'https://www.nationaltrustcollections.org.uk/object/647974' },
	},
	hearthRug: {
		title: ['The wool hearth rug', '炉前羊毛毯'],
		provenance: ['The Browns of Chester hearth rug at Erddig measures 2.07 metres long. Its seven borders and floral panels inspired this narrower rug.', '厄尔迪格庄园收藏的切斯特布朗斯炉前毯长2.07米。本室较窄的地毯取材于原毯的七重边饰和花卉纹格。'],
		use: ['The rug softens the approach to the settle. A strip of bare floor separates the wool from the slate.', '走向座椅时，毯面可减轻脚步声。一道木地板将羊毛与炉前石板隔开。'],
		reference: { label: 'National Trust · 1151851', href: 'https://www.nationaltrustcollections.org.uk/object/1151851' },
	},
	basket: {
		title: ['The willow basket', '柳条纸篓'],
		provenance: ['Dryad of Leicester made the early twentieth-century wastepaper basket at Stoneywell Cottage. In this room the willow strips pass alternately inside and outside the upright stakes.', '莱斯特的 Dryad 作坊制作了斯托尼韦尔小屋收藏的二十世纪初纸篓。本室纸篓以柳条从竖直的经条内外交错穿过。'],
		use: ['The flared mouth sits beside the chair where a writer can drop discarded drafts. Bound rims hold the shape of the weave.', '外撇的篓口位于椅旁，方便丢入废稿。包边固定了编织物的形状。'],
		reference: { label: 'National Trust · 1702054', href: 'https://www.nationaltrustcollections.org.uk/object/1702054' },
	},
	centralRug: {
		title: ['The study carpet', '书房地毯'],
		provenance: ['The Met’s Silk Animal Carpet, woven in sixteenth-century Iran, inspired the deer among flowering vines. The study’s wool version sets them on a madder field around a gold medallion, inside narrow guard stripes.', '花藤间的鹿纹取意于大都会艺术博物馆收藏的十六世纪伊朗动物纹丝毯。书房的羊毛地毯以茜红为底，鹿群环绕金色团花，四周饰有细条边纹。'],
		use: ['The pile runs under the writing area. Listen to the difference as you step from the floorboards onto the carpet.', '毯面延伸至书写区。由木地板踏上地毯时，可以听出脚步声的变化。'],
		reference: {
			label: 'The Met · 14.40.721',
			href: 'https://www.metmuseum.org/art/collection/search/446642',
		},
	},
	domeRug: {
		title: ['The dome medallion rug', '穹顶团花毯'],
		provenance: ['Maqsud Kashani’s Ardabil Carpet of 1539–40 places pendant motifs around a central medallion. The radial pattern and repeated borders here were drawn for the chart desk.', '马克苏德·卡尚尼制作于1539至1540年的阿尔达比勒地毯，以垂饰纹环绕中央团花。本室的放射纹样和多重边框专为绘图桌绘制。'],
		use: ['The medallion centres the plotting place. Closely spaced bundles of pale warp threads finish the two short ends.', '团花标出绘图区域的中心。两处短边以密集的浅色经线束收尾。'],
		reference: { label: 'LACMA · 53.50.2', href: 'https://collections.lacma.org/object/15378' },
	},
	flatweave: {
		title: ['The library flatweave', '书架旁的平织毯'],
		provenance: ['The Latin American Cultural Center holds a naturally dyed Zapotec wool rug woven in Teotitlán del Valle, Oaxaca, in 1987. The stepped pattern here was drawn thread by thread for the library corner.', '拉丁美洲文化中心收藏了一件1987年织于瓦哈卡州特奥蒂特兰德尔巴耶的萨波特克羊毛毯，以天然染料染色。书架旁的阶梯纹样则是为这一角落逐线绘制的。'],
		use: ['Look for the bound ends and the corner ties. The flat red field marks the place to stand while choosing a volume.', '可留意包边和角部系带。平整的红色毯面标出了选书时站立的位置。'],
		reference: { label: 'Latin American Cultural Center · Zapotec Rug, 1987', href: 'https://permanentexhibit.lasaweb.org/en/the-arts-in-latin-america/' },
	},
	desk: {
		title: ['The writing desk', '书桌'],
		provenance: ['Kipling’s study at Bateman’s supplies the arrangement of a working desk beside the window. The walnut top, leather insert and drawer arrangement were designed for this study. The faceted ink bottle adapts the bevelled glass, ink chamber and brass hinge of the Llanerchaeron pair (National Trust 546922).', '书桌临窗的布局取自贝特曼庄园的吉卜林书房。胡桃木桌面、皮革嵌面和抽屉布局为本书房设计。墨水瓶的切面玻璃、墨腔和黄铜铰链取材于兰埃罗恩庄园收藏的一对墨水瓶（英国国民信托 546922）。'],
		use: ['Sit at the blotter to read the biography. If the owner has listed an email address, take the pen or blank sheet to write to the owner. Finish the letter to open a draft in your mail app.', '在吸墨垫前落座，可阅读桌上的传记。若主人留有电子邮箱，点选笔或空白信纸即可写信。写好后可在邮件应用中打开草稿。'],
		reference: batemans,
	},
	globe: {
		title: ['The terrestrial globe', '地球仪'],
		provenance: ['The globe at Bateman’s suggested a terrestrial sphere within reach of the writer. This globe carries a modern map drawn from Natural Earth coastlines.', '贝特曼庄园的地球仪启发了这件桌上陈设。球面的现代地图依据 Natural Earth 海岸线数据绘制。'],
		use: ['Turn the sphere to follow the coasts. The red pin marks the locality represented by the visitor’s time zone.', '转动球体可沿着海岸线观察。红针标记访客时区所代表的地点。'],
		reference: batemans,
	},
	bookcase: {
		title: ['The modular campaign bookcase', '模块式行军书柜'],
		provenance: ['Each shelf is a carrying box. The folding doors park along the side and back, leaving the brass pulls recessed for travel. The room uses the assembled FreeCAD design from the campaign furniture collection.', '每层书架都是一个可搬运的箱体。折门沿侧面和背面收起，嵌入式黄铜提手便于运输。房间采用行军家具系列的 FreeCAD 组装模型。'],
		use: ['Slim pamphlets face out on stands. Hardbacks too tall for an opening lie in piles with their spines visible. One box is fitted with a lock for the registers. Below, open the leather travelling case for the owner’s visiting card. If the card lists an email address, select it to return to your letter. Its pen tray and blotter follow Leamington Spa Art Gallery & Museum’s Edwardian writing case, M3390.1981.', '薄册由斜架正面陈列。高于格口的精装书平放叠起，书脊朝外。一格加锁，用于存放登记簿。打开下层皮制旅行文具盒，可见主人的名片。若名片上印有电子邮箱，点选即可继续写信。笔槽和吸墨垫参考利明顿温泉美术馆与博物馆收藏的爱德华时期文具盒（M3390.1981）。'],
		reference: {
			label: 'Modular campaign bookcase · FreeCAD',
			href: '/experiments/freecad/modular-campaign-bookcase',
		},
	},
	sofa: {
		title: ['The leather Chesterfield', '切斯特菲尔德皮沙发'],
		provenance: ['Wallington’s English Chesterfield, made about 1880, has a deep-buttoned red leather back. Here two loose cushions sit between the rolled arms.', '沃灵顿庄园收藏的英式切斯特菲尔德沙发制于约1880年，红色皮革靠背饰有深嵌纽扣。本室沙发在卷边扶手之间放置了两个活动坐垫。'],
		use: ['Sit under the standard lamp. The wool rug rests in folds over the rolled arm. Its striped border and small checks follow a travelling rug in the National Railway Museum.', '可坐在落地灯下阅读。羊毛毯自然垂搭在卷形扶手上。条纹边和细格纹参考英国国家铁路博物馆收藏的旅行毯。'],
		useReference: { label: 'National Railway Museum · 1978-527', href: 'https://collection.sciencemuseumgroup.org.uk/objects/co225686/woollen-victorian-travelling-rug' },
		reference: { label: 'National Trust · 582679', href: 'https://www.nationaltrustcollections.org.uk/object/582679' },
	},
	deskChair: {
		title: ['The writing chair', '书桌椅'],
		provenance: ['The Mount Stewart ladderback chair of about 1770 has horizontal back rails and an upholstered drop-in seat. The writing chair uses plain slats and a seat pad cut to the timber frame.', '斯图尔特山庄收藏的梯背椅制于约1770年，椅背有横档，座框内嵌软垫。本室书桌椅的横档为素面，坐垫按木框轮廓裁成。'],
		use: ['The open sides leave room for the writer’s elbows. Take the seat to face the blotter and the front window.', '无扶手的两侧为手肘留出空间。坐下即可面向吸墨垫与正面的窗户。'],
		reference: { label: 'National Trust · 1219656.8', href: 'https://www.nationaltrustcollections.org.uk/object/1219656.8' },
	},
	bureauChair: {
		title: ['The chart chair', '绘图椅'],
		provenance: ['The chair retains the study’s timber ladderback frame. Its removable wool seat takes its fruit-tree motif and coarse tent stitch from the nineteenth-century dining chairs at Bateman’s.', '此椅沿用书房的梯背木框。可拆的羊毛坐垫采用果树纹样和粗斜针，取材于贝特曼故居十九世纪的餐椅。'],
		use: ['The chair faces the plotting sheet. Its narrow seat fits between the two banks of flat files.', '椅子面向绘图纸，窄座面可容于两列平抽屉之间。'],
		reference: { label: 'National Trust · 760838.1', href: 'https://www.nationaltrustcollections.org.uk/object/760838.1' },
	},
	bureau: {
		includes: ['table'],
		title: ['The chart bureau', '绘图柜'],
		provenance: ['Sir John Soane’s Museum keeps an early nineteenth-century English oak plan chest fitted with brass handles. This bureau divides the flat storage between two pedestals, leaving knee space between them.', '约翰·索恩爵士博物馆收藏的一座十九世纪初英式橡木图纸柜配有黄铜拉手。本室绘图柜将平抽屉分置两侧，中央留出膝部空间。'],
		use: ['Flat drawers keep charts spread out. The seated surveyor faces the garden light across the plotting sheet.', '平抽屉可摊放图纸，坐在窗前，借自然光绘图。'],
		reference: { label: 'Sir John Soane’s Museum · XF350', href: 'https://collections.soane.org/object-xf350' },
	},
	table: {
		title: ['The plotting surface', '绘图台面'],
		provenance: ['Where Soane’s English plan chest holds drawings in a single cabinet, the study’s plotting top spans two drawer banks. A leather pad supports the sheet while the writer uses a rule.', '索恩博物馆收藏的英式图纸柜为单柜，本室绘图台面则横跨两列抽屉。尺下的图纸由皮垫承托。'],
		use: ['Follow the observation marks across the ruled sheet. The graduated boxwood rule lies along the plotted points.', '沿纸面的格线查看观测标记。带刻度的黄杨木尺正对着图上的测点。'],
		reference: { label: 'Sir John Soane’s Museum · XF350', href: 'https://collections.soane.org/object-xf350' },
	},
	bensonTripod: {
		title:['The guest-room tripod lamps','客房三足灯'],
		provenance:['The pair follows an early twentieth-century brass tripod by W. A. S. Benson. Its three scrolls carry the stem down to little pad feet; with a shade the recorded lamp stands 50 cm high.','此对灯取材于本森二十世纪初设计的黄铜三足灯。三条弯腿由灯柱伸至扁平的足端，原件连罩高五十厘米。'],
		use:['A lamp stands on either side of the guest bed. The broad shade lights the correspondence laid out beside the left lamp.','客床两侧各置一灯，宽灯罩照亮左侧桌上的信纸。'],
		reference:{label:'BADA · W. A. S. Benson tripod',href:'https://www.bada.org/object/brass-tripod-lamp-was-benson'},
	},
	biachLamp: {
		title:['The east-bedroom reading lamps','东卧室阅读灯'],
		provenance:['Josef Hoffmann designed the original in 1903–04 for Katharina Biach’s bedroom in Vienna. The house pair follows its domed white-metal foot, slender uprights and gathered pale shade.','霍夫曼于一九〇三至〇四年为维也纳的卡塔琳娜·比亚赫卧室设计原灯。本室的一对灯沿用拱形白金属底座、细支杆和褶边浅色灯罩。'],
		use:['The upright rods leave the bedside table open beneath the shade, with room for spectacles and a letter.','纤细的支杆使灯罩下方保持开敞，床头还能放置眼镜和信件。'],
		reference:{label:'Leopold Museum · 4587',href:'https://onlinecollection.leopoldmuseum.org/en/object/4692-table-lamp/'},
	},
	fairyLight: {
		title:['The nursery fairy lights','儿童房小夜灯'],
		provenance:['Clarke’s English child’s fairy light held a candle under a vented glass dome. The Science Museum Group dates its example broadly to 1870–1940. Here the shallow dish and dome enclose a small electric lamp.','克拉克的英式儿童夜灯将蜡烛置于带气孔的玻璃罩内。科学博物馆集团将藏品断代为一八七〇至一九四〇年。本室沿用浅碟与圆罩，内置小电灯。'],
		use:['Each twin bed has a low night light on either side, leaving space above the lamps to reach across the table.','两张小床两侧都有矮夜灯，伸手即可取用床头物品。'],
		reference:{label:'Science Museum Group · 1982-561/2',href:'https://collection.sciencemuseumgroup.org.uk/objects/co120936/childs-fairy-night-light'},
	},
	deskLamp: {
		title: ['The green desk lamp', '绿罩台灯'],
		provenance: ['After the signed American Emeralite No. 8734 recorded by Harp Gallery, item 42935. Its 1916 patent mark places this pattern after the Edwardian period. The original measures nine inches wide and thirteen and a half inches high.', '此灯参考 Harp Gallery 编号42935的美国 Emeralite 8734 型台灯。其1916年专利标记表明该款式晚于爱德华时代。原件宽9英寸、高13.5英寸。'],
		use: ['Pull the beaded chain beneath the shade. The lamp throws a pool of warm light onto the paper beside the blotter.', '拉动灯罩下的珠链，暖光便照在吸墨垫旁的纸上。'],
		reference: {
			label: 'Harp Gallery · 42935',
			href: 'https://www.harpgallery.com/p/emeralite-antique-office-or-library-antique-banker-desk-lamp-mcfaddin/42935',
		},
	},
	floorLamp: {
		title: ['The reading standard', '阅读落地灯'],
		provenance: ['W. A. S. Benson designed the brass and copper standard lamp at Standen in 1895. The study’s brass standard has a weighted foot and a curved neck that places its shade over the sofa arm.', 'W. A. S. 本森于1895年设计了斯坦登庄园收藏的黄铜与紫铜落地灯。本室黄铜灯配加重底座，弯颈将灯罩伸至沙发扶手上方。'],
		use: ['Turn the switch on the stem. The flex runs from the weighted foot to the wall socket. Inside the opal shade, a spring of tungsten glows in a bayonet bulb modelled on an 80 × 55 mm example from about 1913.', '转动立杆上的开关。灯线从加重底座通向墙上插座。乳白色灯罩内装着卡口灯泡，点亮后可见螺旋钨丝发光。灯泡以一枚约1913年制、长80毫米、直径55毫米的实物为蓝本。'],
		reference: { label: 'National Trust · 1214320', href: 'https://www.nationaltrustcollections.org.uk/object/1214320' },
		useReference: { label: 'Science Museum Group · Y7000.1814', href: 'https://collection.sciencemuseumgroup.org.uk/objects/co8420446/light-bulb-with-spring-like-element-and-bayonet-cap' },
	},
	palm: {
		title: ['The palm stand', '棕榈花架'],
		provenance: ['A turned tripod table devised for the parlour palm. Its blue-and-white planter carries a floral pattern drawn for this study. Four parlour palms (Chamaedorea elegans) share the pot. The youngest fronds stand upright above the older, arching leaves.', '三足车木小几为客厅棕榈而设，青花盆上的花纹为本室绘制。盆中合栽四株袖珍椰子（Chamaedorea elegans），新叶直立，老叶向外弯垂。'],
		use: ['A hole under the pot drains into its blue-rimmed dish. Watch the feathered fronds move as air crosses them from the fan or an open window.', '多余的水从盆底小孔流入蓝边浅碟。风机或窗外吹来的风拂过羽状长叶，叶尖随之摆动。'],
		reference: { label: 'Museum of the Home · Worcester pot and stand, 184/2015', href: 'https://collections.museumofthehome.org.uk/object-id-45851' },
	},
	aspidistra: {
		title: ['The aspidistra stand', '蜘蛛抱蛋花架'],
		provenance: ['A plain terracotta pot sits on this tall oak stand by the books. Pinned rails and a slatted shelf brace its four legs.', '书边的高橡木花架上摆着素陶盆。带木销的横档与板条搁架支撑四条架腿。'],
		use: ['Each broad leaf rises on its own stalk. Three small pads inside the glazed earthenware saucer hold the pot above its runoff, keeping water off the polished wood.', '宽大的叶子各自从叶柄抽出。釉陶托盘中的三个小支点托起花盆，使盆底离开积水，也保护了上蜡的木几。'],
		reference: { label: 'London Museum · redware flowerpot, 18338', href: 'https://www.londonmuseum.org.uk/collections/v/object-116461/pot-flower-pot/' },
	},
	heatPump: {
		title: ['The wall heat pump', '壁挂式热泵'],
		provenance: ['A modern addition to the study. Mitsubishi Electric’s M-Series wall units provide a reference for the high intake, adjustable outlet vane and hand control. The condenser stands outside on the service wing.', '书房后加的现代设备。高位进风口、可调出风导板和遥控器参考三菱电机 M 系列壁挂机。室外机设在附翼的设备墙边。'],
		use: ['The handset lives in the desk drawer. Set the fan there and watch the long fronds below the outlet. A concealed run above the ceiling connects the two units.', '遥控器收在书桌抽屉里。调节风速，可看到出风口下方的长叶随风摆动。两台机组通过天花板上方暗敷的管线连接。'],
		reference: { label: 'Mitsubishi Electric · M-Series wall unit', href: 'https://www.mitsubishicomfort.com/products/m-series/msz-fs' },
	},
	irons: {
		title: ['The hearth implements', '炉边用具'],
		provenance: ['The polished ironwork takes its cue from the Hadden fire irons in Edinburgh. A copper coal hod stands alongside the tools.', '磨亮的铁具参考爱丁堡的 Hadden 炉具，旁边配有铜煤斗。'],
		use: ['The poker loosens the bed of fuel and the shovel carries out ash. The raised lip of the hod guides coal towards the grate.', '火钩可拨松燃料，炉铲可清灰。煤斗的高唇便于将煤倒向炉篦。'],
		reference: {
			label: 'University of Edinburgh · Hadden',
			href: 'https://www.artisansinscotland.shca.ed.ac.uk/items/show/6',
		},
	},
} as const;

export type FurnitureKind = keyof typeof furnitureNotes;

export function isRug(kind: FurnitureKind) {
	return kind === 'centralRug' || kind === 'domeRug' || kind === 'flatweave' || kind === 'hearthRug';
}

export function noteFor(kind: FurnitureKind): FurnitureNote {
	return furnitureNotes[kind];
}
