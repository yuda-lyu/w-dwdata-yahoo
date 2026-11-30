import createDwdata from './createDwdata.mjs'
import { YAHOO_MARKET } from './yahooSymbol.mjs'


/**
 * 以通用之Yahoo代號規則建立下載、存檔、同步與取代號之函數(核心單獨使用；無市場專屬之選項)。
 * 代號只收ASCII：'^'(指數)可選，其後為1~4段之字母、數字與'&'，段與段之間以'.'、'-'或'='分隔，長度1~24，轉為大寫(如'AAPL'、'brk-b'轉為'BRK-B'、'2330.TW'、'^GSPC'、'EURUSD=X')；不補後綴、不改股別之寫法。
 * 各函數之說明見createDwdata。
 *
 * @function WDwdataYahoo
 * @returns {Object} 回傳物件 { downloadData, saveData, syncData, getCode }
 * @example
 *
 * import WDwdataYahoo from 'w-dwdata-yahoo'
 *
 * let { downloadData, saveData, syncData, getCode } = WDwdataYahoo()
 * console.log(getCode('brk-b'))
 * // => 'BRK-B'
 *
 */
let WDwdataYahoo = () => {
    return createDwdata(YAHOO_MARKET)
}


export default WDwdataYahoo
