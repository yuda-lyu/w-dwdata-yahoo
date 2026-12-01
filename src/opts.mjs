//opt之讀取(內部使用; 本套件之單一擁有者, 四入口共用): 每入口以wsemi之getOptReader(tag, opt, { keys })建立一個讀取函數rd, keys之各鍵於入口依序預讀(快照: 只讀一般物件之自有屬性、每鍵只取一次), 其後嚴格鍵(rd.strict)、執行參數(rd、rd.int)、轉傳之值(rd.read)皆讀同一份快取, 不再讀opt
//opt本身(V4丙): 非一般物件或不可讀時一般之鍵視為未給; 讀嚴格鍵之入口經rd.strict拒'invalid opt: must be a readable object'


let MSG_KEYS = 'invalid market.optKeys: must include every key read by normalizeSymbol'


/**
 * 有嚴格鍵之入口(downloadData、saveData、syncData)於最前拒非一般物件或不可讀之opt(內部使用；V4丙：讀嚴格鍵之函數拒之，於最前拒使opt之判定先於一般參數)：rd.opt為'invalid'或'unreadable'時經wsemi之rd.strict拋其訊息'invalid opt: must be a readable object'(訊息之單一擁有者為wsemi)；'absent'與'object'不動作。
 *
 * @function rejectOpt
 * @param {Function} rd - wsemi之getOptReader之回傳
 */
let rejectOpt = (rd) => {
    if (rd.opt === 'invalid' || rd.opt === 'unreadable') {
        rd.strict('opt', undefined, () => true, 'a readable object') //opt非一般物件時rd.strict必拋(不讀鍵)
    }
}


/**
 * 建立供市場描述之normalizeSymbol讀其專屬選項之視圖(內部使用)：只能讀market.optKeys所列之鍵(讀其他鍵即拋'invalid market.optKeys: must include every key read by normalizeSymbol')，皆讀入口之同一個讀取函數(同一份快照)。
 * view.rd為wsemi之getOptReader之讀取函數加鍵白名單：view.rd(key, def, check, desc, defDesc)(執行參數：無效或讀取拋錯改用預設，opt.debug時警告)、view.rd.int、view.rd.read、view.rd.status，另帶view.rd.opt、view.rd.debug、view.rd.funLog；view.strict(key, def, check, desc)即rd.strict(決定資料口徑：未給用預設，讀取拋錯或給了而無效即拋；opt非一般物件或不可讀即拋'invalid opt: must be a readable object')。
 *
 * @function makeView
 * @param {Function} rd - wsemi之getOptReader之回傳
 * @param {Array} optKeys - 市場專屬之鍵名陣列
 * @returns {Object} 回傳凍結之物件 { rd, strict }
 */
let makeView = (rd, optKeys) => {
    let declared = (key) => {
        if (!optKeys.includes(key)) {
            throw new Error(MSG_KEYS)
        }
    }
    let vrd = (key, def, check, desc, defDesc) => {
        declared(key)
        return rd(key, def, check, desc, defDesc)
    }
    vrd.int = (key, def, spec, desc) => {
        declared(key)
        return rd.int(key, def, spec, desc)
    }
    vrd.read = (key) => {
        declared(key)
        return rd.read(key)
    }
    vrd.status = (key) => {
        declared(key)
        return rd.status(key)
    }
    vrd.opt = rd.opt
    vrd.debug = rd.debug
    vrd.funLog = rd.funLog
    let strict = (key, def, check, desc) => {
        declared(key)
        return rd.strict(key, def, check, desc)
    }
    return Object.freeze({ rd: vrd, strict })
}


export { rejectOpt, makeView }
