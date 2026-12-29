//fixture, 核心測試之夾具: 測試專用之市場描述(會補後綴、讀一個專屬之嚴格鍵), 使「網址、檔名、log、res.code用的是正規化後之代號」仍有鑑別力(使用者給之代號與資料來源所用之代號不同)


let MSG_TEST_SYMBOL = 'invalid symbol: must be a test code like \'1234\', \'1234.TA\' or \'^TIX\''


//testMarket, 測試用之市場: 4位數字可帶後綴'.TA'或'.TB', 未帶時依opt.board(專屬之嚴格鍵, 'TA'或'TB', 預設'TA')補上; 指數為'^'接3個字母
let testMarket = {
    pkg: 'w-dwdata-yahoo-test',
    optKeys: ['board'],
    normalizeSymbol: (symbol, view) => {
        if (typeof symbol !== 'string') {
            throw new Error(MSG_TEST_SYMBOL)
        }
        let board = view.strict('board', null, (v) => v === 'TA' || v === 'TB', 'one of \'TA\', \'TB\'')
        if (/^\^[A-Za-z]{3}$/.test(symbol)) {
            return symbol.toUpperCase()
        }
        let m = /^([0-9]{4})(?:\.(TA|TB))?$/i.exec(symbol)
        if (m === null) {
            throw new Error(MSG_TEST_SYMBOL)
        }
        let suffix = m[2] ? m[2].toUpperCase() : null
        if (suffix !== null && board !== null && suffix !== board) {
            throw new Error('invalid opt.board: must be the same as the suffix of symbol')
        }
        return `${m[1]}.${suffix || board || 'TA'}`
    },
}


let fixture = {
    market: testMarket,
    MSG_TEST_SYMBOL,
    pkg: 'w-dwdata-yahoo-test',
    symbol: '1234', //使用者給之代號
    code: '1234.TA', //資料來源所用之代號
    gmtoffset: 28800, //來源回應之meta.gmtoffset(秒)
    tzName: 'Asia/Taipei',
    currency: 'TWD',
    openHm: '09:00', //當地開盤時刻(合成之時間戳用)
    crossHm: '01:00', //當地之凌晨時刻, 其UTC日期與當地日期不同(時區換日之測試)
    //另一組時區(負偏移): 當地晚間之UTC日期為次日
    tzWest: { gmtoffset: -18000, tzName: 'America/New_York', openHm: '09:30', crossHm: '21:00' },
    //請求網址中之代號段: [使用者給之代號, 網址路徑中之代號(已經encodeURIComponent)]
    urlCases: [['1234', '1234.TA'], ['1234.ta', '1234.TA'], ['5678.TB', '5678.TB'], ['^tix', '%5ETIX']],
    badSymbol: 'AAPL', //測試市場之格式不合之代號
    //存檔之檔名: [使用者給之代號, 檔名]
    fileCases: [['1234', '1234.TA.json'], ['5678.TB', '5678.TB.json'], ['^tix', '^TIX.json']],
}


export default fixture
