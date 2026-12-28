import getTrace from 'wsemi/src/getTrace.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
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
 * 建立定時同步之任務(內部使用，供syncData)。設定已於建立時檢測並存為快照(含絕對路徑fp與timeSyncInterval)，每輪以同一快照呼叫。
 * run()先裝好計時器，再立即執行一輪(故於回調內呼叫stop()即生效，不再裝上計時器)；某輪尚未結束時到點之下一輪略過(不重入)；'syncDone'送出時該輪已結束，故於其回調內呼叫run()即立即執行新一輪；某輪失敗只印出，下一輪再試。
 *
 * @function createSync
 * @param {Object} s - 設定，同saveWithSettings，另有timeSyncInterval
 * @returns {Object} 回傳物件 { run, stop }
 */
let createSync = (s) => {
    let trace = getTrace({ onTrace: s.onTrace })
    let t = null
    let busy = false
    let n = 0

    let core = () => {
        if (busy) {
            return
        }
        busy = true
        n++
        let k = n
        if (trace) {
            trace('syncRun', { n: k })
        }
        //busy於送出syncDone之前即放開, 使其回調內之run()立即執行新一輪; 之後不得再放開(新一輪可能已在進行)
        saveWithSettings(s)
            .then((res) => {
                busy = false
                if (trace) {
                    trace('syncDone', { n: k, status: res.status, kind: res.kind })
                }
            })
            .catch((err) => {
                busy = false
                console.log(`can not sync data for symbol[${s.code}] ${getDiagBriefErr(err, { format: 'text', nested: ['cause'] })}`)
                if (trace) {
                    trace('syncDone', { n: k, status: 'error', kind: '' })
                }
            })
    }

    //run, 先裝好計時器再立即執行一輪: 首輪之回調內呼叫stop()時計時器已存在而被清除(原型先執行一輪再裝計時器, 回調內stop()後仍裝上)
    let run = () => {
        clearInterval(t)
        t = setInterval(() => {
            core()
        }, s.timeSyncInterval)
        core()
    }

    let stop = () => {
        clearInterval(t)
        t = null
    }

    return {
        run,
        stop,
    }
}


export { TIME_SYNC_INTERVAL, SYNC_KEYS, readSyncInterval, createSync }
export default createSync
