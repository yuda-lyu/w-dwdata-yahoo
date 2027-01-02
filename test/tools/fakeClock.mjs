import { realTimers } from 'w-dwdata-source/src/WDwdataSource.mjs'
import { createFakeTimers, traceAdvance, waitUntil } from 'w-dwdata-source/test/tools/fakeTimers.mjs'
import runtime from '../../src/runtime.mjs'


//假時鐘之接線: 以w-dwdata-source之假時鐘取代本套件之時鐘(src/runtime.mjs), 等待與逾時只在推進時到期, 不真的等待
//節制與停抓之狀態依時鐘物件分開, 故每次setClock即為全新之狀態(前一案之停抓不影響後一案)


//setClock, 換上新之假時鐘; now為起點(牆鐘毫秒, 預設2026-01-01T00:00:00Z), 回傳:
//- clock: 假時鐘(now、mono、advance、advanceTo、delays、pending)
//- evs: 經trace收集之事件; of(type)為其中某型別者; waits()為各次重試前之等待毫秒數
//- trace(onTrace): 觀察回調, 收集事件並於'wait'與'retry'時推進時鐘至該等待到期, 再轉呼叫onTrace(交還其回傳值)
let setClock = (now) => {
    let clock = createFakeTimers({ now })
    let evs = []
    let advance = traceAdvance(clock, evs)
    runtime.timers = clock
    let of = (type) => evs.filter((e) => e.type === type)
    return {
        clock,
        evs,
        of,
        waits: () => of('retry').map((e) => e.ms),
        trace: (onTrace) => (e) => {
            advance(e)
            return typeof onTrace === 'function' ? onTrace(e) : undefined
        },
    }
}


//restoreClock, 還原為真時鐘
let restoreClock = () => {
    runtime.timers = realTimers
}


//watchFetch, 計算已收到標頭之回應數(供「標頭已到而本體未完」之同步點); 回傳 { count, restore }
let watchFetch = () => {
    let realFetch = globalThis.fetch
    let n = 0
    globalThis.fetch = async (...args) => {
        let r = await realFetch(...args)
        n++
        return r
    }
    return {
        count: () => n,
        restore: () => {
            globalThis.fetch = realFetch
        },
    }
}


export { setClock, restoreClock, watchFetch, waitUntil }
