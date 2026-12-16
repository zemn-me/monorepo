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
	includes?: readonly FurnitureKind[];
}

const furnitureNotes = {
	clock: {
		title: ['The longcase clock', '落地摆钟'],
		provenance: ['The glazed trunk and brass weights recall the circa-1900 J. Smith and Sons longcase clock in the National Trust collection. The enamel dial follows an Edwardian example recorded by Worboys Antiques, reference 212758. The eye beneath the hands comes from the website.', '玻璃柜门和黄铜重锤参考约1900年的英国落地摆钟。珐琅表盘参考 Worboys Antiques 编号212758的爱德华时期实例。指针下方的眼睛取自网站标志。'],
		use: ['Read the local hour against the Roman numerals and the minutes at the outer track. The pendulum marks a beat each second.', '罗马数字表示当地小时，外圈刻度指示分钟。钟摆每秒一拍。'],
		reference: { label: 'National Trust · J. Smith and Sons', href: 'https://www.nationaltrustcollections.org.uk/object/902584' },
	},
	sideTable: {
		title: ['The photograph table', '相框几'],
		provenance: ['A small round occasional table designed for the end of the sofa. Its three legs support a top just wide enough for a keepsake.', '沙发一端的小圆几为本室而设。三条腿托着恰好容下一件纪念品的桌面。'],
		use: ['Turn the framed photograph to read the inscription on its back. The print and its caption come from the seasonal gallery.', '转动相框，可读到背面的题注。照片和题注均取自四季画廊。'],
	},
	basket: {
		title: ['The willow basket', '柳条纸篓'],
		provenance: ['This wastepaper basket was woven in the model for the writing desk. Its horizontal willow strips pass alternately inside and outside the upright stakes.', '这个纸篓专为书桌建模编织。柳条在直立的经条内外交错穿行。'],
		use: ['The flared mouth sits beside the chair where a writer can drop discarded drafts. Bound rims hold the shape of the weave.', '外撇的篓口位于椅旁，方便丢入废稿。包边固定了编织物的形状。'],
	},
	centralRug: {
		title: ['The study carpet', '书房地毯'],
		provenance: ['The field and border come from the Metropolitan Museum’s Silk Animal Carpet, woven in Iran in the second half of the sixteenth century. Its photograph has been scaled to suit this floor.', '毯心与边饰取自大都会艺术博物馆收藏的动物纹丝毯。原件织于十六世纪后半叶的伊朗，照片按本室地板尺寸调整。'],
		use: ['The pile runs under the writing area. Listen to the difference as you step from the floorboards onto the carpet.', '毯面延伸至书写区。由木地板踏上地毯时，可以听出脚步声的变化。'],
		reference: {
			label: 'The Met · 14.40.721',
			href: 'https://www.metmuseum.org/art/collection/search/446642',
		},
	},
	domeRug: {
		title: ['The dome medallion rug', '穹顶团花毯'],
		provenance: ['A drawn interpretation of an Iranian dome medallion. The radial pattern and repeated borders were composed for the chart desk.', '图案取意于伊朗穹顶团花。放射纹样和重叠的边框为绘图桌而绘。'],
		use: ['The medallion centres the plotting place. Closely spaced bundles of pale warp threads finish the two short ends.', '团花标出绘图区域的中心。两处短边以密集的浅色经线束收尾。'],
	},
	flatweave: {
		title: ['The library flatweave', '书架旁的平织毯'],
		provenance: ['An original stepped design after Oaxacan flatweaves. The pattern is drawn thread by thread for the library corner.', '原创的阶梯纹样取意于瓦哈卡平织毯，专为书架角落绘成。'],
		use: ['Look for the bound ends and the corner ties. The flat red field marks the place to stand while choosing a volume.', '可留意包边和角部系带。平整的红色毯面标出了选书时站立的位置。'],
	},
	desk: {
		title: ['The writing desk', '书桌'],
		provenance: ['Kipling’s study at Bateman’s supplies the arrangement of a working desk beside the window. The walnut top, leather insert and drawer arrangement were designed for this study.', '书桌临窗的布局取自贝特曼庄园的吉卜林书房。胡桃木桌面、皮革嵌面和抽屉布局为本书房设计。'],
		use: ['Sit at the blotter to read the biography. The front window lights the writing surface during the day.', '在吸墨垫前落座，可阅读桌上的传记。白天，正面的窗户给桌面采光。'],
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
		use: ['Slim pamphlets face out on stands. Hardbacks too tall for an opening lie in piles with their spines visible. One box is fitted with a lock for the registers.', '薄册由斜架正面陈列。高于格口的精装书平放叠起，书脊朝外。一格加锁，用于存放登记簿。'],
		reference: {
			label: 'Modular campaign bookcase · FreeCAD',
			href: '/experiments/freecad/modular-campaign-bookcase',
		},
	},
	sofa: {
		title: ['The leather Chesterfield', '切斯特菲尔德皮沙发'],
		provenance: ['This study interprets the English Chesterfield of about 1910. The low rolled back continues into the arms. Deep buttons draw the hide into diagonal folds.', '本作取意于约1910年的英式切斯特菲尔德沙发。低矮的卷背与扶手相连，深嵌纽扣将皮面收成菱形褶纹。'],
		use: ['Loose cushions sit above short turned feet. Take a seat beneath the standard lamp to read away from the writing desks.', '活动坐垫下设矮车木足。在落地灯下入座，就可离开书桌安静阅读。'],
	},
	deskChair: {
		title: ['The writing chair', '书桌椅'],
		provenance: ['An original slat-back side chair, made to fit the desk in this room. The seat pad follows the outline of the timber rails.', '这把原创横档靠背椅按书桌尺寸设计。坐垫沿木框的轮廓铺设。'],
		use: ['The open sides leave room for the writer’s elbows. Take the seat to face the blotter and the front window.', '无扶手的两侧为手肘留出空间。坐下即可面向吸墨垫与正面的窗户。'],
	},
	bureauChair: {
		title: ['The chart chair', '绘图椅'],
		provenance: ['A companion to the writing chair, made to the same timber pattern for the chart bureau.', '绘图椅与书桌椅成对，采用同样的木构样式，专为绘图柜配置。'],
		use: ['The chair faces the plotting sheet. Its narrow seat fits between the two banks of flat files.', '椅子面向绘图纸，窄座面可容于两列平抽屉之间。'],
	},
	bureau: {
		includes: ['table'],
		title: ['The chart bureau', '绘图柜'],
		provenance: ['An original cabinet for the room’s survey work. Two low banks of drawers carry the worktop under the casement.', '此柜为本室测绘工作而设计。两列矮抽屉在窗下支撑桌面。'],
		use: ['Flat drawers keep charts spread out. The seated surveyor faces the garden light across the plotting sheet.', '平抽屉可摊放图纸，坐在窗前，借自然光绘图。'],
	},
	table: {
		title: ['The plotting surface', '绘图台面'],
		provenance: ['Designed together with the chart bureau, this narrow timber surface rests across its flat-file pedestals. A leather pad cushions the plotting sheet.', '狭长木台面与绘图柜一同设计，横跨两座平抽屉柜。皮垫衬在绘图纸下。'],
		use: ['Follow the observation marks across the ruled sheet. The graduated boxwood rule lies along the plotted points.', '沿纸面的格线查看观测标记。带刻度的黄杨木尺正对着图上的测点。'],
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
		provenance: ['An original brass standard lamp for the sofa. A weighted foot carries the slender upright, with a curved neck to bring the shade over the arm.', '这盏黄铜落地灯为沙发而设计。加重底座托起细立杆，弯颈把灯罩伸至扶手上方。'],
		use: ['Turn the switch on the stem. The lamp shines down towards the reader’s lap, with a flex running from its foot to the wall socket.', '转动立杆上的开关。灯光向下照亮膝上的书，灯线从底座通向墙上插座。'],
	},
	palm: {
		title: ['The palm stand', '棕榈花架'],
		provenance: ['A turned tripod table devised for the parlour palm. Its blue-and-white planter carries a floral pattern drawn for this study.', '三足车木小几为客厅棕榈而设，青花盆上的花纹为本室绘制。'],
		use: ['The pot rests on the circular top. Air from the heat pump moves the long feathered fronds, with the greatest movement towards their tips.', '花盆置于圆几上。热泵吹出的气流拂动羽状长叶，叶尖摆动最为明显。'],
	},
	aspidistra: {
		title: ['The aspidistra stand', '蜘蛛抱蛋花架'],
		provenance: ['A taller companion to the palm stand. This original arrangement pairs a dark turned table with a plain terracotta pot by the books.', '此架比棕榈架略高。书边的深色车木几搭配素陶盆，为本室原创陈设。'],
		use: ['Each broad leaf rises on its own stalk. The raised top holds the spreading foliage above the floor beside the shelves.', '宽大的叶子各自从叶柄抽出。几面将舒展的叶丛托起，离开书架旁的地面。'],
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

export function noteFor(kind: FurnitureKind): FurnitureNote {
	return furnitureNotes[kind];
}
