import isestr from 'wsemi/src/isestr.mjs'
import isFileName from 'wsemi/src/isFileName.mjs'
import { rdStrict } from './opts.mjs'


//組成寫入路徑之參數之檢測(內部使用; 本套件之單一判定, saveData與syncData共用); 判定同w-dwdata-binance之checkPaths(非空字串、不含NUL; 一段之名稱另經wsemi之isFileName之Windows嚴格規則), 訊息依'invalid <名稱>: must be <種類>'且不帶輸入值
//wsemi尚無路徑參數之單一判定函數, 本檔為本套件自寫之最小實作(wsemi提供後改用, 見sgud/rule/rulebook.md之W17)


//SEGMENT_OPT, 路徑之一段之規則(wsemi isFileName): 固定套Windows之嚴格規則而不依執行環境, 同一值於各平台之結果相同
let SEGMENT_OPT = { platform: 'win32', win32Strict: true }


let MSG_NAME = 'invalid name: must be a single folder name (non-empty, no path separators, not \'.\' or \'..\', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)'


//isPathRoot, 根資料夾路徑(fdData): 非空字串且不含NUL; 為使用端指定之路徑, 可含分隔字元與'..'
let isPathRoot = (v) => {
    return isestr(v) && !v.includes('\0')
}


//isPathName, 組成路徑之一段(name): 另須只指向上層資料夾內之一個項目(不含'/'與反斜線、不為'.'與'..'、不含控制字元與<>:"|?*、尾端非點或空白、不為Windows保留裝置名)
let isPathName = (v) => {
    return isPathRoot(v) && isFileName(v, SEGMENT_OPT)
}


/**
 * 檢測name(資料夾名；一般參數)，無效即拋(固定訊息，不帶輸入值)。
 *
 * @function checkName
 * @param {*} name - 資料夾名
 */
let checkName = (name) => {
    if (!isPathName(name)) {
        throw new Error(MSG_NAME)
    }
}


/**
 * 讀取快照之opt.fdData(決定寫入目標之嚴格鍵)：undefined與null視為未給(用'./data')；給了而無效(非字串、空字串、含NUL)或讀取拋錯即拋'invalid opt.fdData: must be a non-empty string without NUL characters'，不改用預設(改用預設會使資料寫到使用端未預期之處)。
 *
 * @function readFdData
 * @param {Object} snap - opt之快照
 * @returns {String} 回傳根資料夾路徑
 */
let readFdData = (snap) => {
    return rdStrict(snap, 'fdData', './data', isPathRoot, 'a non-empty string without NUL characters')
}


/**
 * 取得代號之存檔檔名：'<代號>.json'；不合wsemi之isFileName之Windows嚴格規則者(第一段為保留裝置名，如'CON.json'、'CON.DE.json')加前綴'_'(如'_CON.json')，再驗最終檔名。
 *
 * @function fileNameOf
 * @param {String} code - 資料來源所用之代號(已經通用之Yahoo代號規則驗證)
 * @returns {String} 回傳檔名
 */
let fileNameOf = (code) => {
    let fn = `${code}.json`
    if (!isFileName(fn, SEGMENT_OPT)) {
        fn = `_${fn}`
    }
    if (!isFileName(fn, SEGMENT_OPT)) { //防禦: 通用之代號規則只收字母、數字與'^&.-=', 加前綴後必合
        throw new Error('invalid symbol: must be usable as a file name')
    }
    return fn
}


export { SEGMENT_OPT, MSG_NAME, isPathRoot, isPathName, checkName, readFdData, fileNameOf }
