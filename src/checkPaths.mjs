import chkPath from 'wsemi/src/chkPath.mjs'


//組成寫入路徑之參數之檢測(內部使用; 本套件之單一判定, saveData與syncData共用): 判定與訊息皆取wsemi之chkPath(非空字串、不含NUL、不為純空白〔純空白經path.resolve會成為名稱為空白之資料夾〕; 一段之名稱另經wsemi之isFileName之Windows嚴格規則, 不依執行環境), 訊息依'invalid <名稱>: must …'且不帶輸入值


//FD_DATA, opt.fdData之預設
let FD_DATA = './data'


/**
 * 檢測name(資料夾名；一般參數)，無效即拋wsemi之chkPath(name, 'name', { nonBlank: true, segment: true })之訊息(分層，不帶輸入值)：非字串或空字串為'invalid name: must be a non-empty string'；含NUL為'invalid name: must not contain a NUL character'；純空白(含全形空白等)為'invalid name: must be a non-blank string'；非單一段(含路徑分隔字元、'.'與'..'、控制字元與<>:"|?*、尾端點或空白、Windows保留裝置名)為'invalid name: must be a single file or folder name (...)'。
 *
 * @function checkName
 * @param {*} name - 資料夾名
 */
let checkName = (name) => {
    let msg = chkPath(name, 'name', { nonBlank: true, segment: true })
    if (msg !== '') {
        throw new Error(msg)
    }
}


/**
 * 讀取opt.fdData(決定寫入目標之嚴格鍵；內部使用)：以wsemi之rd.strictPath讀取(判定同chkPath之{ nonBlank: true, winName: true })；undefined與null視為未給(用'./data')；給了而無效或讀取拋錯即拋，不改用預設(改用預設會使資料寫到使用端未預期之處)。訊息為wsemi之分層訊息(不帶輸入值)：非字串、空字串或讀取拋錯為'invalid opt.fdData: must be a non-empty string'；含NUL為'invalid opt.fdData: must not contain a NUL character'；純空白(含全形空白等)為'invalid opt.fdData: must be a non-blank string'；路徑之任一段為純空白為'invalid opt.fdData: must not contain a blank path segment'；於Windows，路徑之任一段為不含副檔名之保留裝置名(如'con')或尾端為點或半形空白為'invalid opt.fdData: must not contain a name that is reserved on Windows or ends with a dot or space'(寫檔必失敗，故於下載前即拒)；opt非一般物件或不可讀為'invalid opt: must be a readable object'。
 *
 * @function readFdData
 * @param {Function} rd - wsemi之getOptReader之回傳
 * @returns {String} 回傳根資料夾路徑
 */
let readFdData = (rd) => {
    return rd.strictPath('fdData', FD_DATA, { nonBlank: true, winName: true })
}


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


export { FD_DATA, checkName, readFdData, fileNameOf }
