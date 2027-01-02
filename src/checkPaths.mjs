import chkPath from 'wsemi/src/chkPath.mjs'


/**
 * 取得代號之存檔檔名：'<代號>.json'；不合wsemi之chkPath之一段之規則(isFileName之Windows嚴格規則)者(第一段為保留裝置名，如'CON.json'、'CON.DE.json')加前綴'_'(如'_CON.json')，再驗最終檔名。
 *
 * @function fileNameOf
 * @param {String} code - 資料來源所用之代號(已經通用之Yahoo代號規則驗證)
 * @returns {String} 回傳檔名
 */
let fileNameOf = (code) => {
    let ok = (fn) => chkPath(fn, 'file name', { segment: true }) === ''
    let fn = `${code}.json`
    if (!ok(fn)) {
        fn = `_${fn}`
    }
    if (!ok(fn)) { //防禦: 通用之代號規則只收字母、數字與'^&.-=', 加前綴後必合
        throw new Error('invalid symbol: must be usable as a file name')
    }
    return fn
}


export { fileNameOf }
export default fileNameOf
