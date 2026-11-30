//通用之Yahoo代號規則(單一擁有者): 只收ASCII; '^'(指數)可選, 其後為1~4段之字母、數字與'&', 段與段之間以'.'、'-'或'='分隔(如AAPL、BRK-B、2330.TW、^GSPC、EURUSD=X、GC=F、M&M.NS); 長度1~24; 轉為大寫
//不補後綴、不改股別之寫法(如'BRK.B'照送, 來源以連字號表示股別而回404, downloadData得[]); 市場專屬之轉換(補後綴、股別寫法)由市場描述之normalizeSymbol處理(見createDwdata)
let RE_SYMBOL = /^\^?[A-Za-z0-9&]+(?:[.\-=][A-Za-z0-9&]+){0,3}$/


let MSG_SYMBOL = 'invalid symbol: must be a Yahoo symbol like \'AAPL\', \'BRK-B\', \'2330.TW\' or \'^GSPC\''


/**
 * 依通用之Yahoo代號規則轉換代號(內部使用)：格式合者回傳轉為大寫之代號，不合(非字串、非ASCII、長度不在1~24、格式不符)者回傳null。先驗格式再轉大寫(免得依locale之轉大寫把其他字元變成ASCII)。
 *
 * @function toYahooSymbol
 * @param {*} v - 代號
 * @returns {String|null} 回傳大寫之代號或null
 */
let toYahooSymbol = (v) => {
    if (typeof v !== 'string' || v.length < 1 || v.length > 24 || !RE_SYMBOL.test(v)) {
        return null
    }
    return v.toUpperCase()
}


/**
 * 依通用之Yahoo代號規則轉換代號，格式不合即拋'invalid symbol: must be a Yahoo symbol like ...'(固定訊息，不帶輸入值)。
 *
 * @function normalizeYahooSymbol
 * @param {String} symbol - 代號，例如 'AAPL'、'brk-b'、'2330.TW'、'^GSPC'
 * @returns {String} 回傳大寫之代號
 */
let normalizeYahooSymbol = (symbol) => {
    let r = toYahooSymbol(symbol)
    if (r === null) {
        throw new Error(MSG_SYMBOL)
    }
    return r
}


//YAHOO_MARKET, 通用之市場描述(核心單獨使用時; 無市場專屬之選項)
let YAHOO_MARKET = {
    pkg: 'w-dwdata-yahoo',
    optKeys: [],
    normalizeSymbol: (symbol) => normalizeYahooSymbol(symbol),
}


export { MSG_SYMBOL, toYahooSymbol, normalizeYahooSymbol, YAHOO_MARKET }
export default normalizeYahooSymbol
