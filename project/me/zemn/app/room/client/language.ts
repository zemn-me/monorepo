import { Text, selectText } from '#root/ts/react/lang/index.js';

const inscriptions = {
	'South window curtains': '南窗窗帘',
	'West window curtains': '西窗窗帘',
	Time: '时间',
	Weather: '天气',
	Season: '季节',
	Passage: '通行',
	Local: '当地',
	Noon: '正午',
	Midnight: '午夜',
	Clear: '晴',
	Overcast: '阴',
	Rain: '雨',
	Snow: '雪',
	Mist: '雾',
	Study: '书房',
	Grounds: '庭园',

	Journal: '日记',
	'Reading journal…': '正在读取日记…',
	'Journal unavailable. Reopen to retry.': '无法读取日记，请合上后重试。',
	Appointments: '预约簿',
	'Key register': '钥匙登记簿',
	locked: '已上锁',
	unlocked: '已解锁',
	'Reading key history…': '正在读取钥匙记录…',
	'No key history yet.': '暂无钥匙记录。',
	'Key history unavailable. Reopen to retry.': '无法读取钥匙记录，请合上后重试。',
	Engaged: '已预约',
	'All day': '全天',
	'No engagements': '无预约',
	'Consulting the calendar…': '正在查阅日程…',
	'Calendar unavailable. Reopen to retry.': '无法读取日程，请合上后重试。',
	Winter: '冬季',
	Spring: '春季',
	Summer: '夏季',
	Autumn: '秋季',
	'Enter with headset': '使用头显进入',
	'Reading room': '书房',
	Biography: '个人简介',
	Contents: '目录',
	Index: '索引',
	'Compiled by': '编者',
	Correspondence: '通信',
	Battery: '电量',
	Sunrise: '日出',
	Sunset: '日落',
	'Polar day': '极昼',
	'Polar night': '极夜',
	Outdoor: '室外',
	Connection: '网络连接',
	Offline: '离线',
	Online: '在线',
	'No reading': '无读数',
	'DURATION OF DAYLIGHT': '日照时长',
	h: '小时',
	Accelerometer: '加速度计',
	' AXIS': ' 轴',
	'Annual record': '年度记录',
	' pp.': ' 页',
	'CURRICULUM VITAE': '个人简历',
	'LIBRARY CATALOGUE': '藏书目录',
	'Annual volumes,': '年刊，',
	'Essays and correspondence shelved by year.': '文章与书信按年份排列。',
	'Astrological Chart': '星象图',
	'Celestial bodies and orbital debris': '天体与轨道碎片',
	'Meridian observations': '子午线观测',
	'Reduction of the afternoon sight': '午后观测数据归算',
	'Repeat the fourth sight before transcribing.': '誊录前请重复第四次观测。',
	'FIELD SHEET   /   IV': '观测记录   /   IV',
	'NORTH AMERICA': '北美洲',
	'SOUTH AMERICA': '南美洲',
	EUROPE: '欧洲',
	AFRICA: '非洲',
	ASIA: '亚洲',
	AUSTRALIA: '澳大利亚',
	'INDIAN OCEAN': '印度洋',
	'PACIFIC OCEAN': '太平洋',
	'ATLANTIC OCEAN': '大西洋',
} as const;
export type Inscription = keyof typeof inscriptions;

export function roomLanguages(languages: readonly string[], zone?: string) {
	return zone === 'Asia/Shanghai' ? ['zh-CN', ...languages] : languages;
}
export function inscriptionLanguage(languages: readonly string[]) {
	const editions = languages.map(language => {
		const tag = new Intl.Locale(language);
		return tag.language === 'zh' && tag.maximize().script === 'Hans'
			? 'zh-CN'
			: tag.language;
	});
	return selectText(Text('en', 'en'), Text('zh-CN', 'zh'))(editions).text;
}
export function roomText(languages: readonly string[]) {
	const chinese = inscriptionLanguage(languages) === 'zh';
	return (key: Inscription) => (chinese ? inscriptions[key] : key);
}
