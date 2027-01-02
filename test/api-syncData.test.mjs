import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { TIME_SYNC_INTERVAL } from '../src/syncData.mjs'
import createDwdata from '../src/createDwdata.mjs'
import fx from './tools/fixture.mjs'
import createFakeServer from './tools/fakeServer.mjs'
import { setClock, restoreClock, waitUntil } from './tools/fakeClock.mjs'
import { makeResult, body } from './tools/chartData.mjs'


//規格: sgud/rule/rulebook.md 之 W13(syncData: 建立時檢測、定時整檔覆寫、不重入、失敗不中斷、停止與重新開始)、W15(建立時之快照與絕對路徑)、W19(錯誤之log經摘要)
//計時由假時鐘推進, 各輪之結束以syncDone事件同步; 假伺服器之腳本用完後回410, 多出之請求會現形

let { syncData } = createDwdata(fx.market)

let fdRoot = path.resolve('./test/_tmp/api-syncData')
let server = null
let c = null //假時鐘與其事件(tools/fakeClock.mjs)
let logReal = console.log

let o = (x = {}) => ({ endpoint: server.url, timeInterval: 0, fdData: fdRoot, ...x, onTrace: c.trace(x.onTrace) })
let ok200 = () => ({ status: 200, body: body(makeResult(4)) })
let rep = (n, s) => Array.from({ length: n }, () => s)

//done, 等到第n次syncDone; types, 依序之同步事件(不含請求之事件)
let done = async (n) => {
    await waitUntil(() => c.of('syncDone').length >= n)
    return c.of('syncDone')[n - 1]
}
let types = () => c.evs.filter((e) => e.type.startsWith('sync')).map((e) => `${e.type}${e.n}`)

//settle, 讓已就緒之回調與本機之收送執行完畢(否定斷言之觀察窗: 時間不由時鐘推進者不會發生, 只需讓微任務與I/O回調跑完)
let settle = async () => {
    for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setImmediate(resolve))
    }
}


describe('api-syncData', function() {

    before(async function() {
        server = await createFakeServer()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    beforeEach(function() {
        server.reset()
        c = setClock()
        console.log = logReal
    })

    afterEach(function() {
        console.log = logReal
        server.end()
    })

    after(async function() {
        restoreClock()
        console.log = logReal
        await server.close()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    it('Y1 建立時即檢測參數: 無效即同步拋錯(未啟動計時器、未連網、未建檔)', function() {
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
        //有效者回傳 { run, stop }, 建立時不連網、不計時
        let p = syncData('y1', fx.symbol, o())
        assert.deepStrictEqual(Object.keys(p), ['run', 'stop'])
        assert.deepStrictEqual([c.clock.delays, c.evs, server.reqs().length], [[], [], 0])
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'y1')), false)
    })

    it('Y2 run立即執行一輪並整檔存檔, stop後不再執行', async function() {
        server.push(ok200(), ok200())
        let p = syncData('y2', fx.symbol, o({ timeSyncInterval: 1000 }))
        p.run()
        let e = await done(1)
        assert.deepStrictEqual([e.n, e.status, e.kind], [1, 'saved', 'ok'])
        assert.ok(fs.existsSync(path.join(fdRoot, 'y2', `${fx.code}.json`)))
        p.stop()
        c.clock.advance(10000)
        await settle()
        assert.deepStrictEqual([types(), server.reqs().length, c.clock.pending()], [['syncRun1', 'syncDone1'], 1, 0])
    })

    it('Y3 定時重複執行: 每經一個間隔一輪(不提早), 每輪皆整檔覆寫(不追加)', async function() {
        server.push(...rep(4, ok200()))
        let p = syncData('y3', fx.symbol, o({ timeSyncInterval: 1000 }))
        p.run()
        for (let n of [1, 2, 3]) {
            await done(n)
            if (n < 3) {
                c.clock.advance(999)
                await settle()
                assert.strictEqual(c.of('syncRun').length, n)
                c.clock.advance(1)
            }
        }
        p.stop()
        assert.deepStrictEqual(c.of('syncDone').map((x) => [x.n, x.status]), [[1, 'saved'], [2, 'saved'], [3, 'saved']])
        assert.strictEqual(server.reqs().length, 3)
        let j = JSON.parse(fs.readFileSync(path.join(fdRoot, 'y3', `${fx.code}.json`), 'utf8'))
        assert.strictEqual(j.rows.length, 4)
        assert.deepStrictEqual(fs.readdirSync(path.join(fdRoot, 'y3')), [`${fx.code}.json`])
    })

    it('Y4 不重入: 某輪尚未結束時, 到點之各輪略過(syncSkip); 該輪結束後之到點才有下一輪', async function() {
        server.push({ hang: true }, ok200())
        console.log = () => {} //第1輪被切斷時會印出失敗原因
        let p = syncData('y4', fx.symbol, o({ timeSyncInterval: 1000, timeRequest: 300000, retryTimes: 0 }))
        p.run()
        await waitUntil(() => server.reqs().length === 1)
        c.clock.advance(3500)
        await settle()
        assert.deepStrictEqual([types(), server.reqs().length], [['syncRun1', 'syncSkip1', 'syncSkip1', 'syncSkip1'], 1])
        //第1輪結束(伺服器放棄之), 其後之到點才有第2輪
        server.end()
        assert.strictEqual((await done(1)).status, 'failed')
        c.clock.advance(500)
        assert.strictEqual((await done(2)).status, 'saved')
        p.stop()
    })

    it('Y5 某輪拋錯或失敗不中斷任務, 下一輪再試; 建立後改動opt不影響(快照); 拋錯之log只印錯誤之摘要', async function() {
        let opt = o({ timeSyncInterval: 1000000, useShowLog: true })
        server.push(...rep(4, { status: 500, body: 'x' }), ...rep(3, ok200()))
        let ls = []
        let boom = false
        console.log = (...args) => {
            let l = args.map((v) => String(v)).join(' ')
            if (boom && l.endsWith('downloading...')) {
                boom = false
                throw new Error('SECRET-boom /path/x', { cause: Object.assign(new Error('SECRET'), { code: 'ENOENT' }) }) //碼在其cause(同fetch之錯誤)
            }
            ls.push(l)
        }
        let p = syncData('y5', fx.symbol, opt)
        p.run()
        let e1 = await done(1)
        assert.deepStrictEqual([e1.status, e1.kind], ['failed', 'httpError']) //失敗: 不寫檔
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'y5')), false)
        c.clock.advance(1000000)
        assert.strictEqual((await done(2)).status, 'saved')
        //建立後把dayStart、fdData、endpoint改為無效 ⇒ 不影響(建立時之快照)
        opt.dayStart = 'bad'
        opt.fdData = ''
        opt.endpoint = 'x'
        c.clock.advance(1000000)
        assert.strictEqual((await done(3)).status, 'saved')
        //某輪拋錯(此處以log之輸出拋錯觸發) ⇒ 以'error'回報並印出代號與錯誤之摘要(類別與碼, 不含訊息), 任務續行
        boom = true
        c.clock.advance(1000000)
        let e4 = await done(4)
        c.clock.advance(1000000)
        let e5 = await done(5)
        p.stop()
        console.log = logReal
        assert.deepStrictEqual([e4.status, e4.kind], ['error', ''])
        assert.strictEqual(e5.status, 'saved')
        assert.deepStrictEqual(ls.filter((l) => l.startsWith('can not sync')), [`can not sync data for symbol[${fx.code}] (Error ENOENT)`])
        assert.ok(ls.every((l) => !l.includes('SECRET')))
    })

    it('Y6 timeSyncInterval: 預設6小時; 有效者(含數字字串)依之; 無效改用預設, 不拋', async function() {
        assert.strictEqual(TIME_SYNC_INTERVAL, 6 * 3600 * 1000)
        let cases = [[undefined, TIME_SYNC_INTERVAL], [null, TIME_SYNC_INTERVAL], [50, 50], ['50', 50], [1, 1], [0, TIME_SYNC_INTERVAL], [-5, TIME_SYNC_INTERVAL], [1.5, TIME_SYNC_INTERVAL], [Infinity, TIME_SYNC_INTERVAL], [NaN, TIME_SYNC_INTERVAL], ['x', TIME_SYNC_INTERVAL], [1e300, TIME_SYNC_INTERVAL], [2147483647, 2147483647], [2147483648, TIME_SYNC_INTERVAL]]
        for (let [v, ms] of cases) {
            server.reset()
            c = setClock()
            server.push(ok200())
            let p = syncData('y6', fx.symbol, o({ timeSyncInterval: v, timeRequest: 7 }))
            p.run()
            await done(1)
            p.stop()
            assert.deepStrictEqual(c.clock.delays.filter((d) => d !== 7), [ms], String(v)) //另有請求之逾時(7)
        }
    })

    it('Y7 於觀察回調內呼叫stop()即生效: syncRun內者該輪不執行、不送請求、無syncDone; syncDone內者不再有下一輪; 其後再run()照常執行', async function() {
        //W13
        for (let [at, evs, n] of [['syncRun', ['syncRun1'], 0], ['syncDone', ['syncRun1', 'syncDone1'], 1]]) {
            server.reset()
            c = setClock()
            server.push(...rep(3, ok200()))
            let p = null
            let on = true
            p = syncData('y7', fx.symbol, o({
                timeSyncInterval: 1000,
                onTrace: (e) => {
                    if (on && e.type === at) {
                        p.stop()
                    }
                },
            }))
            p.run()
            await waitUntil(() => types().length === evs.length)
            await settle()
            c.clock.advance(5000)
            await settle()
            assert.deepStrictEqual([types(), server.reqs().length, c.clock.pending()], [evs, n, 0], at)
            //重新啟動
            on = false
            p.run()
            await waitUntil(() => c.of('syncDone').length === n + 1)
            p.stop()
            assert.strictEqual(server.reqs().length, n + 1, at)
        }
        //未曾run()而stop()者不拋錯
        syncData('y7', fx.symbol, o()).stop()
    })

    it('Y11 run()之後隨即stop(): 不執行該輪、不送請求、不存檔, 其後亦不再到點', async function() {
        //W13
        server.push(ok200())
        let p = syncData('y11', fx.symbol, o({ timeSyncInterval: 1000 }))
        p.run()
        p.stop()
        await settle()
        c.clock.advance(5000)
        await settle()
        assert.deepStrictEqual([c.of('syncDone').length, c.of('attempt').length, server.reqs().length, c.clock.pending()], [0, 0, 0, 0])
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'y11')), false)
    })

    it('Y12 某輪進行中stop(): 該輪照常完成並存檔, 但不再送出觀察事件(含syncDone); 隨即再run()者於舊輪結束後立即執行新一輪, 不並行、不等間隔', async function() {
        //W13
        for (let again of [false, true]) {
            server.reset()
            c = setClock()
            let fp = path.join(fdRoot, `y12${again}`, `${fx.code}.json`)
            //第1輪: 500之後重試; 於等待重試時停止(時鐘由本案推進)
            server.push({ status: 500, body: 'x' }, ok200(), ok200())
            let evs = []
            let p = syncData(`y12${again}`, fx.symbol, { ...o({ timeSyncInterval: 1000000, timeRetry: 50 }), onTrace: (e) => evs.push(e.type) })
            p.run()
            await waitUntil(() => evs.includes('retry'))
            p.stop()
            if (again) {
                p.run()
                p.run() //多次亦只開一輪
            }
            let n = evs.length
            await settle()
            assert.strictEqual(server.reqs().length, 1, '舊輪未結束前不並行')
            c.clock.advance(50)
            await waitUntil(() => fs.existsSync(fp))
            if (again) {
                await waitUntil(() => evs.includes('syncDone'))
                assert.deepStrictEqual(evs.slice(n), ['syncRun', 'attempt', 'result', 'done', 'syncDone'])
            }
            await settle()
            assert.strictEqual(server.reqs().length, again ? 3 : 2)
            p.stop()
            if (!again) {
                assert.deepStrictEqual(evs.slice(n), [])
            }
            c.clock.advance(5000000)
            await settle()
            assert.strictEqual(server.reqs().length, again ? 3 : 2)
        }
    })

    it('Y9 重複呼叫run()只保留一個計時器: 每間隔只有一輪; stop()後不再有下一輪', async function() {
        //W13
        server.push(...rep(5, ok200()))
        let p = syncData('y9', fx.symbol, o({ timeSyncInterval: 1000 }))
        p.run()
        await done(1)
        p.run()
        await done(2)
        assert.strictEqual(c.clock.pending(), 1)
        c.clock.advance(1000)
        await done(3)
        await settle()
        assert.strictEqual(c.of('syncRun').length, 3)
        p.stop()
        c.clock.advance(10000)
        await settle()
        assert.deepStrictEqual([c.of('syncRun').length, server.reqs().length], [3, 3])
    })

    it('Y8 建立時即把寫入之路徑轉為絕對路徑: 建立後改變工作目錄, 各輪仍寫到建立時之處', async function() {
        //W15
        let cwd0 = process.cwd()
        let rel = path.relative(cwd0, path.join(fdRoot, 'y8rel'))
        let other = path.join(fdRoot, 'y8other')
        fs.mkdirSync(other, { recursive: true })
        server.push(ok200())
        let p = syncData('n', fx.symbol, o({ fdData: rel }))
        process.chdir(other)
        try {
            p.run()
            assert.strictEqual((await done(1)).status, 'saved')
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
        for (let boom of [false, true]) {
            let first = boom ? 'error' : 'saved'
            let p = null
            server.reset()
            c = setClock()
            server.push(...(boom ? [] : [ok200()]), { hang: true })
            console.log = (...args) => {
                if (boom && String(args[0]).endsWith('downloading...')) {
                    boom = false
                    throw new Error('boom') //使第1輪拋錯
                }
            }
            p = syncData('y10', fx.symbol, o({
                timeRequest: 5000,
                retryTimes: 0,
                useShowLog: true,
                onTrace: (e) => {
                    if (e.type === 'syncDone' && e.n === 1) {
                        p.run()
                    }
                },
            }))
            p.run()
            assert.strictEqual((await done(1)).status, first)
            assert.deepStrictEqual(types(), ['syncRun1', 'syncDone1', 'syncRun2'], first) //於回調內同步開始
            //第2輪懸置中: 再呼叫run()略過
            await waitUntil(() => server.reqs().length === (first === 'saved' ? 2 : 1))
            p.run()
            await settle()
            assert.deepStrictEqual(types().slice(3), ['syncSkip2'], first)
            //第2輪結束後可再執行
            c.clock.advance(5000)
            let e2 = await done(2)
            assert.deepStrictEqual([e2.status, e2.kind], ['failed', 'timeout'])
            server.push(ok200())
            p.run()
            assert.strictEqual((await done(3)).status, 'saved')
            p.stop()
        }
    })

})
