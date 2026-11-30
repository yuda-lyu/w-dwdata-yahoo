import iseint from 'wsemi/src/iseint.mjs'
import cint from 'wsemi/src/cint.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'


//opt之讀取(內部使用; 本套件之單一擁有者, 四入口共用): 每入口一次檢測opt本身, 再把用到之各鍵各讀一次存為快照, 其後一律讀快照(不再讀opt)
//wsemi之getOptReader無「讀取拋錯即無效」之嚴格讀取, 本檔之嚴格讀取為本套件自寫之最小實作(wsemi提供後改用, 見sgud/rule/rulebook.md之W17)


//READ_FAILED, 快照中「讀取拋錯」之標記(凍結之物件): 嚴格鍵遇之即拒; 執行參數遇之改用預設(opt.debug時另警告)
let READ_FAILED = Object.freeze({ readFailed: true })


let MSG_OPT = 'invalid opt: must be a readable object'


/**
 * 檢測opt本身(內部使用)：undefined與null視為未給(回傳null)；其餘須為可讀之一般物件(原型為Object.prototype或null)，否則拋'invalid opt: must be a readable object'(陣列、函數、數字、字串、類別實例、已撤銷之Proxy、取原型即拋錯之Proxy皆是)。
 *
 * @function checkOpt
 * @param {*} opt - 呼叫端之opt
 * @returns {Object|null} 回傳opt本身，未給時為null
 */
let checkOpt = (opt) => {
    if (opt === undefined || opt === null) {
        return null
    }
    let b = false
    try {
        if (typeof opt === 'object') {
            let p = Object.getPrototypeOf(opt)
            b = p === Object.prototype || p === null
        }
    }
    catch (err) {
        b = false
    }
    if (!b) {
        throw new Error(MSG_OPT)
    }
    return opt
}


/**
 * 取得opt之快照(內部使用)：先以checkOpt檢測opt本身，再對keys之各鍵各讀一次(只讀自有屬性，不讀繼承鍵)；讀取拋錯(存取器、Proxy之陷阱)者記為READ_FAILED。回傳凍結之無原型物件，其後一律讀快照，不再讀opt(檢測之值即使用之值)。
 *
 * @function snapOpt
 * @param {*} opt - 呼叫端之opt
 * @param {Array} keys - 鍵名陣列
 * @returns {Object} 回傳凍結之快照物件
 */
let snapOpt = (opt, keys) => {
    let o = checkOpt(opt)
    let snap = Object.create(null)
    for (let k of new Set(keys)) {
        let v
        if (o !== null) {
            try {
                v = Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined
            }
            catch (err) {
                v = READ_FAILED
            }
        }
        snap[k] = v
    }
    return Object.freeze(snap)
}


/**
 * 讀取快照之嚴格鍵(決定資料口徑、下載來源或寫入目標之選項；內部使用)：undefined與null視為未給(用預設)；給了而無效(check未回傳恰為true、check拋錯)或讀取拋錯(READ_FAILED)即拋'invalid opt.<名稱>: must be <種類>'，不帶輸入值，不改用預設。
 *
 * @function rdStrict
 * @param {Object} snap - snapOpt之回傳
 * @param {String} key - 鍵名
 * @param {*} def - 預設值
 * @param {Function} check - 檢測函數(v)=>布林值，須回傳恰為true才算有效
 * @param {String} desc - 種類描述，例如 'a boolean'
 * @returns {*} 回傳選項值(檢測之值即使用之值)
 */
let rdStrict = (snap, key, def, check, desc) => {
    let v = snap[key]
    let msg = `invalid opt.${key}: must be ${desc}`
    if (v === READ_FAILED) {
        throw new Error(msg)
    }
    if (v === undefined || v === null) {
        return def
    }
    let b = false
    try {
        b = check(v) === true
    }
    catch (err) {
        b = false
    }
    if (!b) {
        throw new Error(msg)
    }
    return v
}


/**
 * 讀取opt之整數類執行參數(內部使用)：undefined與null視為未給，給了而無效(非整數、Infinity、'0x10'、超出安全整數、超出spec範圍、讀取拋錯等)者改用預設，不拋錯；有效者(數字或數字字串)以wsemi之cint轉為數值後回傳(iseint通過者cint，其後一律使用轉換值)。
 * 無效時之警告(opt.debug為true才輸出，不含輸入值)由wsemi之getOptReader處理。
 *
 * @function rdInt
 * @param {Function} rd - wsemi之getOptReader回傳之讀取函數
 * @param {String} key - 鍵名
 * @param {Integer} def - 預設值
 * @param {Object} spec - iseint之範圍設定，例如 { use: 'count' }、{ use: 'timer', min: 1 }
 * @param {String} desc - 種類描述(供opt.debug之警告)，例如 'a non-negative integer'
 * @returns {Integer} 回傳整數
 */
let rdInt = (rd, key, def, spec, desc) => {
    let v = rd(key, undefined, (x) => iseint(x, spec), desc, String(def))
    if (v === undefined) {
        return def
    }
    return cint(v) //-0亦得0(cint不回-0; 測試unit-opts O1釘住)
}


/**
 * 由快照建立執行參數之讀取函數(內部使用)：即wsemi之getOptReader讀快照(opt.debug與opt.funLog取自快照)；讀取拋錯之鍵(READ_FAILED)不通過任何種類檢測，改用預設。
 *
 * @function snapReader
 * @param {String} tag - 警告訊息之前綴(套件名與函數名)
 * @param {Object} snap - snapOpt之回傳(須含debug與funLog兩鍵)
 * @returns {Function} 回傳讀取函數，同wsemi之getOptReader
 */
let snapReader = (tag, snap) => {
    return getOptReader(tag, snap)
}


/**
 * 建立供市場描述之normalizeSymbol讀其專屬選項之視圖(內部使用)：只能讀market.optKeys所列之鍵(讀其他鍵即拋'invalid market.optKeys: must include every key read by normalizeSymbol')，皆讀同一份快照。
 * view.rd同wsemi之getOptReader之讀取函數(執行參數：無效改用預設；讀取拋錯亦改用預設)，view.rd.read(key)回傳原值(讀取拋錯者為undefined)；view.strict(key, def, check, desc)同rdStrict(決定資料口徑：未給用預設，讀取拋錯或給了而無效即拋)。
 *
 * @function makeView
 * @param {String} tag - 警告訊息之前綴
 * @param {Object} snap - snapOpt之回傳
 * @param {Array} optKeys - 市場專屬之鍵名陣列
 * @returns {Object} 回傳凍結之物件 { rd, strict }
 */
let makeView = (tag, snap, optKeys) => {
    let base = snapReader(tag, snap)
    let declared = (key) => {
        if (!optKeys.includes(key)) {
            throw new Error('invalid market.optKeys: must include every key read by normalizeSymbol')
        }
    }
    let rd = (key, def, check, desc, defDesc) => {
        declared(key)
        if (snap[key] === READ_FAILED) {
            return base(key, def, () => false, desc, defDesc)
        }
        return base(key, def, check, desc, defDesc)
    }
    rd.read = (key) => {
        declared(key)
        let v = snap[key]
        return v === READ_FAILED ? undefined : v
    }
    rd.debug = base.debug
    rd.funLog = base.funLog
    let strict = (key, def, check, desc) => {
        declared(key)
        return rdStrict(snap, key, def, check, desc)
    }
    return Object.freeze({ rd, strict })
}


export { READ_FAILED, checkOpt, snapOpt, rdStrict, rdInt, snapReader, makeView }
