import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import { createSync } from 'w-dwdata-source/src/WDwdataSource.mjs'
import runtime from './runtime.mjs'
import { SAVE_KEYS, saveWithSettings } from './saveData.mjs'


//預設之同步間隔(6小時): 日線每個交易日只變動一次
let TIME_SYNC_INTERVAL = 6 * 3600 * 1000


//SYNC_KEYS, 同步所讀之opt之鍵(快照之範圍)
let SYNC_KEYS = [...SAVE_KEYS, 'timeSyncInterval']


/**
 * 讀取同步間隔(執行參數；內部使用)：正整數，上限2147483647，無效改用預設(6小時)。
 *
 * @function readSyncInterval
 * @param {Function} rd - wsemi之getOptReader之回傳(入口之讀取函數)
 * @returns {Integer} 回傳毫秒數
 */
let readSyncInterval = (rd) => {
    return rd.int('timeSyncInterval', TIME_SYNC_INTERVAL, { use: 'timer', min: 1 }, 'a positive integer')
}


/**
 * 建立定時同步之任務(內部使用，供syncData)：計時、不重入、停止與重新開始由w-dwdata-source之createSync處理，各輪以同一快照(設定已於建立時檢測，含絕對路徑fp)執行saveWithSettings。
 * 某輪拋錯者於此印出(底層之訊息不帶代號)，以status為'error'、kind為空字串回報，下一輪再試。各輪之觀察事件經signal.onTrace送出(stop之後不再送出)；stop不中斷進行中之輪，該輪照常完成並存檔。
 *
 * @function makeSync
 * @param {Object} s - 設定，同saveWithSettings，另有timeSyncInterval
 * @returns {Object} 回傳物件 { run, stop }
 */
let makeSync = (s) => {
    let runRound = async (signal) => {
        try {
            return await saveWithSettings({ ...s, onTrace: signal.onTrace })
        }
        catch (err) {
            console.log(`can not sync data for symbol[${s.code}] ${getDiagBriefErr(err, { format: 'text', nested: ['cause'] })}`)
            return { status: 'error', kind: '' }
        }
    }
    return createSync(runRound, { timeSyncInterval: s.timeSyncInterval, label: 'w-dwdata-yahoo', timers: runtime.timers, onTrace: s.onTrace })
}


export { TIME_SYNC_INTERVAL, SYNC_KEYS, readSyncInterval, makeSync }
export default makeSync
