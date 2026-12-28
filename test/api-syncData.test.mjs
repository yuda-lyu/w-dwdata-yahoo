import assert from 'assert'
import fs from 'fs'
import path from 'path'
import timers from '../src/timers.mjs'
import { resetGate } from '../src/requestChart.mjs'
import { TIME_SYNC_INTERVAL } from '../src/syncData.mjs'
import createDwdata from '../src/createDwdata.mjs'
import fx from './tools/fixture.mjs'
import createFakeServer from './tools/fakeServer.mjs'
import { makeResult, body } from './tools/chartData.mjs'


//規格: sgud/rule/rulebook.md 之 W13(syncData: 建立時檢測、定時整檔覆寫、不重入、失敗不中斷、回調內stop生效)、W15(建立時之快照與絕對路徑)、W19(錯誤之log經摘要)

let { syncData } = createDwdata(fx.market)

let fdRoot = path.resolve('./test/_tmp/api-syncData')
let server = null
let sleepReal = timers.sleep
let logReal = console.log
let setIntervalReal = globalThis.setInterval

let o = (x = {}) => ({ endpoint: server.url, timeInterval: 0, fdData: fdRoot, ...x })
let ok200 = () => ({ status: 200, body: body(makeResult(4)) })

//waitEvent, 等到觀察回調收到符合之事件(以事件同步, 不以延時)
let makeTracer = () => {
    let evs = []
    let waiters = []
    let onTrace = (e) => {
        evs.push(e)
        for (let w of [...waiters]) {
            if (w.f(e)) {
                waiters.splice(waiters.indexOf(w), 1)
                w.resolve(e)
            }
        }
    }
    let wait = (f) => {
        let hit = evs.find(f)
        if (hit) {
            return Promise.resolve(hit)
        }
        return new Promise((resolve) => waiters.push({ f, resolve }))
    }
    return { evs, onTrace, wait }
}


describe('api-syncData', function() {

    before(async function() {
        server = await createFakeServer()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    beforeEach(function() {
        server.reset()
        timers.sleep = async () => {}
        console.log = logReal
        globalThis.setInterval = setIntervalReal
        resetGate()
    })

    afterEach(function() {
        console.log = logReal
        globalThis.setInterval = setIntervalReal
        server.end()
    })

    after(async function() {
        timers.sleep = sleepReal
        console.log = logReal
        globalThis.setInterval = setIntervalReal
        resetGate()
        await server.close()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    it('Y1 建立時即檢測參數: 無效即同步拋錯(未啟動計時器、未連網、未建檔)', function() {
        let calls = 0
        globalThis.setInterval = (...args) => {
            calls++
            return setIntervalReal(...args)
        }
        assert.throws(() => syncData('', fx.symbol, o()), /^Error: invalid name: /)
        assert.throws(() => syncData('../x', fx.symbol, o()), /^Error: invalid name: /)
        assert.throws(() => syncData('y1', fx.badSymbol, o()), /^Error: invalid symbol: must be /)
        assert.throws(() => syncData('y1', fx.symbol, o({ dayStart: 'x' })), /^Error: invalid opt\.dayStart: must be a date string YYYY-MM-DD$/)
        assert.throws(() => syncData('y1', fx.symbol, o({ useEvents: 'x' })), /^Error: invalid opt\.useEvents: must be a boolean$/)
        assert.throws(() => syncData('y1', fx.symbol, o({ endpoint: 'x' })), /^Error: invalid opt\.endpoint: must be an http or https URL without credentials, query, fragment or spaces$/)
        assert.throws(() => syncData('y1', fx.symbol, o({ fdData: '' })), /^Error: invalid opt\.fdData: must be a non-empty string$/)
        assert.throws(() => syncData('y1', fx.symbol, o({ fdData: 'a\u0000b' })), /^Error: invalid opt\.fdData: must not contain a NUL character$/)
        assert.throws(() => syncData('y1', fx.symbol, o({ board: 5 })), /^Error: invalid opt\.board: must be one of 'TA', 'TB'$/)
        assert.throws(() => syncData('y1', fx.symbol, 5), /^Error: invalid opt: must be a readable object$/)
        assert.strictEqual(calls, 0)
        assert.strictEqual(server.reqs().length, 0)
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'y1')), false)
        //有效者回傳 { run, stop }, 建立時不連網
        let p = syncData('y1', fx.symbol, o())
        assert.deepStrictEqual(Object.keys(p), ['run', 'stop'])
        assert.strictEqual(server.reqs().length, 0)
        assert.strictEqual(calls, 0)
    })

    it('Y2 run立即執行一輪並整檔存檔, stop後不再執行', async function() {
        let t = makeTracer()
        server.push(ok200(), ok200())
        let p = syncData('y2', fx.symbol, o({ timeSyncInterval: 3600000, onTrace: t.onTrace }))
        p.run()
        let e = await t.wait((x) => x.type === 'syncDone')
        assert.deepStrictEqual([e.n, e.status, e.kind], [1, 'saved', 'ok'])
        assert.ok(fs.existsSync(path.join(fdRoot, 'y2', `${fx.code}.json`)))
        p.stop()
        assert.strictEqual(t.evs.filter((x) => x.type === 'syncRun').length, 1)
        assert.strictEqual(server.reqs().length, 1)
    })

    it('Y3 定時重複執行: 每輪皆整檔覆寫(不追加); 到第3輪時停止', async function() {
        let t = makeTracer()
        server.push(ok200(), ok200(), ok200(), ok200())
        let p = syncData('y3', fx.symbol, o({ timeSyncInterval: 20, onTrace: t.onTrace }))
        p.run()
        await t.wait((x) => x.type === 'syncDone' && x.n === 3)
        p.stop()
        assert.deepStrictEqual(t.evs.filter((x) => x.type === 'syncDone').map((x) => [x.n, x.status]), [[1, 'saved'], [2, 'saved'], [3, 'saved']])
        assert.strictEqual(server.reqs().length, 3)
        let j = JSON.parse(fs.readFileSync(path.join(fdRoot, 'y3', `${fx.code}.json`), 'utf8'))
        assert.strictEqual(j.rows.length, 4)
        assert.deepStrictEqual(fs.readdirSync(path.join(fdRoot, 'y3')), [`${fx.code}.json`])
    })

    it('Y4 不重入: 某輪尚未結束時, 到點之下一輪略過', async function() {
        let t = makeTracer()
        server.push({ hang: true }, ok200())
        console.log = () => {} //第1輪被切斷時會印出失敗原因
        let p = syncData('y4', fx.symbol, o({ timeSyncInterval: 10, timeRequest: 5000, retryTimes: 0, onTrace: t.onTrace }))
        p.run()
        await t.wait((x) => x.type === 'attempt' && x.n === 1)
        //觀察窗(否定斷言): 第1輪懸置期間, 經過約10次到點仍不會有第2輪
        await new Promise((resolve) => setTimeout(resolve, 150))
        assert.strictEqual(t.evs.filter((x) => x.type === 'syncRun').length, 1)
        assert.strictEqual(server.reqs().length, 1)
        //第1輪結束(伺服器放棄之), 之後之到點才有第2輪
        server.end()
        await t.wait((x) => x.type === 'syncDone' && x.n === 1)
        let e = await t.wait((x) => x.type === 'syncDone' && x.n === 2)
        p.stop()
        assert.strictEqual(e.status, 'saved')
    })

    it('Y5 某輪拋錯或失敗不中斷任務, 下一輪再試; 建立後改動opt不影響(快照); 拋錯之log只印錯誤之摘要', async function() {
        let t = makeTracer()
        let opt = o({ timeSyncInterval: 20, onTrace: t.onTrace, useShowLog: true })
        server.push({ status: 500, body: 'x' }, { status: 500, body: 'x' }, { status: 500, body: 'x' }, { status: 500, body: 'x' }, ok200(), ok200(), ok200(), ok200())
        let ls = []
        let boom = false
        console.log = (...args) => {
            let l = args.map((v) => String(v)).join(' ')
            if (boom && l.endsWith('downloading...')) {
                boom = false
                let e = new Error('SECRET-boom /path/x')
                e.code = 'ENOENT'
                throw e
            }
            ls.push(l)
        }
        let p = syncData('y5', fx.symbol, opt)
        p.run()
        let e1 = await t.wait((x) => x.type === 'syncDone' && x.n === 1)
        assert.deepStrictEqual([e1.status, e1.kind], ['failed', 'httpError']) //失敗: 不寫檔
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'y5')), false)
        let e2 = await t.wait((x) => x.type === 'syncDone' && x.n === 2)
        assert.strictEqual(e2.status, 'saved')
        //建立後把dayStart、fdData、endpoint改為無效 ⇒ 不影響(建立時之快照; 原型: 之後每輪reject)
        opt.dayStart = 'bad'
        opt.fdData = ''
        opt.endpoint = 'x'
        let e3 = await t.wait((x) => x.type === 'syncDone' && x.n === 3)
        assert.strictEqual(e3.status, 'saved')
        //某輪拋錯(此處以log之輸出拋錯觸發) ⇒ 以'error'回報並印出錯誤之摘要(類別與碼, 不含訊息), 任務續行
        boom = true
        let e4 = await t.wait((x) => x.type === 'syncDone' && x.n === 4)
        let e5 = await t.wait((x) => x.type === 'syncDone' && x.n === 5)
        p.stop()
        console.log = logReal
        assert.deepStrictEqual([e4.status, e4.kind], ['error', ''])
        assert.strictEqual(e5.status, 'saved')
        assert.ok(ls.includes(`can not sync data for symbol[${fx.code}] (Error ENOENT)`), ls.join(' | '))
        assert.ok(ls.every((l) => !l.includes('SECRET')))
    })

    it('Y6 timeSyncInterval: 預設6小時; 有效者(含數字字串)依之; 無效改用預設', async function() {
        assert.strictEqual(TIME_SYNC_INTERVAL, 6 * 3600 * 1000)
        let cases = [[undefined, TIME_SYNC_INTERVAL], [null, TIME_SYNC_INTERVAL], [50, 50], ['50', 50], [1, 1], [0, TIME_SYNC_INTERVAL], [-5, TIME_SYNC_INTERVAL], [1.5, TIME_SYNC_INTERVAL], [Infinity, TIME_SYNC_INTERVAL], ['x', TIME_SYNC_INTERVAL], [2147483647, 2147483647], [2147483648, TIME_SYNC_INTERVAL]]
        for (let [v, ms] of cases) {
            let rec = []
            globalThis.setInterval = (fn, t) => {
                rec.push(t)
                return setIntervalReal(fn, 2147483647)
            }
            let t = makeTracer()
            server.reset()
            server.push(ok200())
            let p = syncData('y6', fx.symbol, o({ timeSyncInterval: v, onTrace: t.onTrace }))
            p.run()
            await t.wait((x) => x.type === 'syncDone')
            p.stop()
            globalThis.setInterval = setIntervalReal
            assert.deepStrictEqual(rec, [ms], String(v))
        }
    })

    it('Y7 於觀察回調(syncRun)內呼叫stop()即生效: 計時器已清除, 不再有下一輪', async function() {
        //W13(原型: run()先執行一輪再裝計時器, 回調內stop()後仍裝上)
        let made = []
        let cleared = []
        let clearIntervalReal = globalThis.clearInterval
        globalThis.setInterval = (fn, ms) => {
            let h = setIntervalReal(fn, ms)
            made.push(h)
            return h
        }
        globalThis.clearInterval = (h) => {
            cleared.push(h)
            return clearIntervalReal(h)
        }
        let p = null
        let t = makeTracer()
        let onTrace = (e) => {
            t.onTrace(e)
            if (e.type === 'syncRun') {
                p.stop()
            }
        }
        server.push(ok200(), ok200(), ok200())
        try {
            p = syncData('y7', fx.symbol, o({ timeSyncInterval: 10, onTrace }))
            p.run()
            await t.wait((x) => x.type === 'syncDone' && x.n === 1)
            //觀察窗(否定斷言): 約10次到點仍不會有第2輪
            await new Promise((resolve) => setTimeout(resolve, 150))
        }
        finally {
            globalThis.clearInterval = clearIntervalReal
        }
        assert.strictEqual(t.evs.filter((x) => x.type === 'syncRun').length, 1)
        assert.strictEqual(server.reqs().length, 1)
        assert.strictEqual(made.length, 1)
        assert.ok(cleared.includes(made[0]))
        //於syncDone之回調內呼叫stop(): 該輪已完成, 不再有下一輪(獨立複審F11)
        let t2 = makeTracer()
        let p2 = null
        server.reset()
        server.push(ok200(), ok200(), ok200())
        p2 = syncData('y7b', fx.symbol, o({
            timeSyncInterval: 10,
            onTrace: (e) => {
                t2.onTrace(e)
                if (e.type === 'syncDone') {
                    p2.stop()
                }
            },
        }))
        p2.run()
        let e2 = await t2.wait((x) => x.type === 'syncDone' && x.n === 1)
        await new Promise((resolve) => setTimeout(resolve, 150))
        assert.strictEqual(e2.status, 'saved')
        assert.strictEqual(t2.evs.filter((x) => x.type === 'syncRun').length, 1)
        assert.strictEqual(server.reqs().length, 1)
        //stop()後再run()可重新啟動
        let t3 = makeTracer()
        let p3 = syncData('y7c', fx.symbol, o({ timeSyncInterval: 3600000, onTrace: t3.onTrace }))
        p3.stop()
        p3.run()
        await t3.wait((x) => x.type === 'syncDone' && x.n === 1)
        p3.stop()
    })

    it('Y9 重複呼叫run()只保留一個計時器: stop()後不再有下一輪', async function() {
        //W13: run()先清舊計時器再裝新者
        let t = makeTracer()
        server.push(ok200(), ok200(), ok200(), ok200(), ok200(), ok200())
        let p = syncData('y9', fx.symbol, o({ timeSyncInterval: 10, onTrace: t.onTrace }))
        p.run()
        await t.wait((x) => x.type === 'syncDone' && x.n === 1)
        p.run()
        await t.wait((x) => x.type === 'syncDone' && x.n === 2)
        p.stop()
        let n = t.evs.filter((x) => x.type === 'syncRun').length
        //觀察窗(否定斷言): 約15次到點仍不會有下一輪
        await new Promise((resolve) => setTimeout(resolve, 150))
        assert.strictEqual(t.evs.filter((x) => x.type === 'syncRun').length, n)
    })

    it('Y8 建立時即把寫入之路徑轉為絕對路徑: 建立後改變工作目錄, 各輪仍寫到建立時之處', async function() {
        //W15
        let cwd0 = process.cwd()
        let rel = path.relative(cwd0, path.join(fdRoot, 'y8rel'))
        let other = path.join(fdRoot, 'y8other')
        fs.mkdirSync(other, { recursive: true })
        let t = makeTracer()
        server.push(ok200())
        let p = syncData('n', fx.symbol, o({ fdData: rel, timeSyncInterval: 3600000, onTrace: t.onTrace }))
        process.chdir(other)
        try {
            p.run()
            let e = await t.wait((x) => x.type === 'syncDone' && x.n === 1)
            assert.strictEqual(e.status, 'saved')
        }
        finally {
            p.stop()
            process.chdir(cwd0)
        }
        assert.ok(fs.existsSync(path.join(fdRoot, 'y8rel', 'n', `${fx.code}.json`)))
        assert.deepStrictEqual(fs.readdirSync(other), [])
    })

    it('Y10 於syncDone之回調內呼叫run(): 立即執行新一輪(前一輪成功或拋錯皆然); 新一輪進行中再呼叫run()仍略過(不重入)', async function() {
        //W13: syncDone表示該輪已結束; run()立即執行一輪
        let runs = (t) => t.evs.filter((x) => x.type === 'syncRun').length
        for (let boom of [false, true]) {
            let t = makeTracer()
            let p = null
            server.reset()
            server.push(...(boom ? [] : [ok200()]), { hang: true })
            console.log = (...args) => {
                if (boom && String(args[0]).endsWith('downloading...')) {
                    boom = false
                    throw new Error('boom') //使第1輪拋錯
                }
            }
            let first = boom ? 'error' : 'saved'
            p = syncData('y10', fx.symbol, o({
                timeSyncInterval: 3600000, //遠大於本案之時長: 第2輪只可能來自run()
                timeRequest: 5000,
                retryTimes: 0,
                useShowLog: true,
                onTrace: (e) => {
                    t.onTrace(e)
                    if (e.type === 'syncDone' && e.n === 1) {
                        p.run()
                    }
                },
            }))
            try {
                p.run()
                let e1 = await t.wait((x) => x.type === 'syncDone' && x.n === 1)
                assert.strictEqual(e1.status, first)
                assert.strictEqual(runs(t), 2, first) //於回調內同步開始
                //第2輪懸置中(前一輪之收尾已執行完畢): 再呼叫run()略過
                await new Promise((resolve) => setImmediate(resolve))
                p.run()
                assert.strictEqual(runs(t), 2, first)
                //第2輪結束後可再執行
                let nReq = first === 'saved' ? 2 : 1
                while (server.reqs().length < nReq) {
                    await new Promise((resolve) => setImmediate(resolve))
                }
                server.end()
                let e2 = await t.wait((x) => x.type === 'syncDone' && x.n === 2)
                assert.deepStrictEqual([e2.status, e2.kind], ['failed', 'network'])
                server.push(ok200())
                p.run()
                let e3 = await t.wait((x) => x.type === 'syncDone' && x.n === 3)
                assert.strictEqual(e3.status, 'saved')
            }
            finally {
                p.stop()
            }
        }
    })

})
