import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { DAY_START } from '../src/saveData.mjs'
import { YAHOO_MARKET } from '../src/yahooSymbol.mjs'
import createDwdata, { checkMarket, readSave } from '../src/createDwdata.mjs'
import fx from './tools/fixture.mjs'
import createFakeServer from './tools/fakeServer.mjs'
import { setClock, restoreClock } from './tools/fakeClock.mjs'
import { tsLocal, makeResult, body, bodyErr } from './tools/chartData.mjs'


//規格: sgud/rule/rulebook.md 之 W12(存檔: 每個標的一個檔、每次整檔原子覆寫、還原價回溯改變之處置、無資料與失敗不覆蓋)、W9(選項之檢測)、W15(快照與絕對路徑)、W20(檔名對應)

let { saveData, downloadData, syncData } = createDwdata(fx.market)
let M = checkMarket(fx.market)

let fdRoot = path.resolve('./test/_tmp/api-saveData')
let server = null
let c = null //假時鐘與其事件(tools/fakeClock.mjs)
let logReal = console.log

//now, 固定之現在: 2026-06-15T12:00:00Z
let NOW = Date.parse('2026-06-15T12:00:00Z')

let o = (x = {}) => ({ endpoint: server.url, timeInterval: 0, fdData: fdRoot, ...x, onTrace: c.trace(x.onTrace) })
let ok200 = (r0) => ({ status: 200, body: body(r0) })

let captureLog = async (fn) => {
    let ls = []
    console.log = (...args) => ls.push(args.map((v) => String(v)).join(' '))
    try {
        let r = await fn()
        return { r, ls }
    }
    finally {
        console.log = logReal
    }
}

let rejected = async (p) => {
    try {
        await p
    }
    catch (err) {
        return err
    }
    assert.fail('Missing expected rejection')
}

//fpOf, 存檔之路徑
let fpOf = (name, file = `${fx.code}.json`) => path.join(fdRoot, name, file)
let readJson = (fp) => JSON.parse(fs.readFileSync(fp, 'utf8'))

//evResult, 含事件之合成回應
let evResult = (n, opt = {}) => {
    let r0 = makeResult(n, opt)
    r0.events = {
        dividends: { [tsLocal('2020-01-06')]: { amount: 0.5, date: tsLocal('2020-01-06') } },
        splits: { [tsLocal('2020-01-08')]: { date: tsLocal('2020-01-08'), numerator: 3, denominator: 2, splitRatio: '3:2' } },
    }
    return r0
}


describe('api-saveData', function() {

    before(async function() {
        server = await createFakeServer()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    beforeEach(function() {
        server.reset()
        c = setClock(NOW)
        console.log = logReal
    })

    afterEach(function() {
        console.log = logReal
    })

    after(async function() {
        restoreClock()
        console.log = logReal
        await server.close()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    it('S1 落檔: 每個標的一個JSON檔(<fdData>/<name>/<代號>.json), 內含檔頭、日線、除權息與分割; 回傳之摘要', async function() {
        //W12
        server.push(ok200(evResult(10)))
        let res = await saveData('s1', fx.symbol, o())
        let fp = fpOf('s1')
        assert.deepStrictEqual(res, {
            status: 'saved',
            kind: 'ok',
            httpStatus: 200,
            attempts: 1,
            halted: false,
            code: fx.code,
            fp,
            n: 10,
            first: '2020-01-02',
            last: '2020-01-11',
            nDividends: 1,
            nSplits: 1,
        })
        assert.ok(fs.statSync(fp).isFile())
        let j = readJson(fp)
        assert.deepStrictEqual(Object.keys(j), ['v', 'code', 'currency', 'exchangeTimezoneName', 'gmtoffset', 'dayStart', 'dayEnd', 'fetchedAt', 'rows', 'dividends', 'splits'])
        assert.deepStrictEqual([j.v, j.code, j.currency, j.exchangeTimezoneName, j.gmtoffset], [1, fx.code, fx.currency, fx.tzName, fx.gmtoffset])
        assert.deepStrictEqual([j.dayStart, j.dayEnd, j.fetchedAt], ['1900-01-01', '2026-06-16', '2026-06-15T12:00:00.000Z'])
        assert.strictEqual(j.rows.length, 10)
        assert.strictEqual(j.rows[0].time, '2020-01-02T00:00:00')
        assert.deepStrictEqual(j.dividends, [{ date: '2020-01-06', amount: 0.5 }])
        assert.deepStrictEqual(j.splits, [{ date: '2020-01-08', numerator: 3, denominator: 2, splitRatio: '3:2' }])
        //請求之期間: 起日為預設之1900-01-01(period1夾在來源可回應之最早), 迄日為UTC之明日再後2天
        let p2 = Date.parse('2026-06-16T00:00:00Z') / 1000 + 2 * 86400
        assert.strictEqual(server.reqs()[0].url, `/v8/finance/chart/${fx.code}?period1=-2208988800&period2=${p2}&interval=1d&events=div%2Csplits`)
        //檔案文字: 各列各佔一行, 以換行結尾
        let text = fs.readFileSync(fp, 'utf8')
        assert.ok(text.endsWith('}\n'))
        assert.strictEqual(text.split('\n').filter((l) => l.startsWith('    {"time":')).length, 10)
        assert.strictEqual(DAY_START, '1900-01-01')
    })

    it('S2 重跑不重複: 整檔覆寫(不追加); 資料夾內只有一個檔(不殘留暫存檔)', async function() {
        server.push(ok200(makeResult(10)), ok200(makeResult(10)), ok200(makeResult(12)))
        await saveData('s2', fx.symbol, o())
        let a = fs.readFileSync(fpOf('s2'), 'utf8')
        await saveData('s2', fx.symbol, o())
        let b = fs.readFileSync(fpOf('s2'), 'utf8')
        assert.strictEqual(a, b) //同一現在之時刻與同一來源 ⇒ 位元組相同
        assert.strictEqual(readJson(fpOf('s2')).rows.length, 10)
        //來源多了2天 ⇒ 12列(不是22列)
        await saveData('s2', fx.symbol, o())
        let rows = readJson(fpOf('s2')).rows
        assert.strictEqual(rows.length, 12)
        for (let k = 1; k < rows.length; k++) {
            assert.ok(rows[k].time > rows[k - 1].time)
        }
        assert.deepStrictEqual(fs.readdirSync(path.join(fdRoot, 's2')), [`${fx.code}.json`])
    })

    it('S3 還原價回溯改變: 新的除權息使既往各日之還原價皆變, 整檔以最新一次為準(不混存兩種口徑)', async function() {
        //W12: 追加會使同一檔內混存不同口徑之還原價
        let r1 = makeResult(8)
        let r2 = makeResult(9) //多一天
        r2.indicators.adjclose[0].adjclose = r2.indicators.adjclose[0].adjclose.map((v) => v * 0.97) //新的除息使既往各日之還原收盤皆變
        server.push(ok200(r1), ok200(r2))
        await saveData('s3', fx.symbol, o())
        let before = readJson(fpOf('s3')).rows
        await saveData('s3', fx.symbol, o())
        let after = readJson(fpOf('s3')).rows
        assert.strictEqual(after.length, 9)
        //前提: 兩次之既往各日還原收盤皆不同
        for (let k = 0; k < 8; k++) {
            assert.notStrictEqual(after[k].AdjClose, before[k].AdjClose)
            //Close(已依分割調整)不變
            assert.strictEqual(after[k].Close, before[k].Close)
            //檔內之還原價全為最新一次之值
            assert.strictEqual(after[k].AdjClose, r2.indicators.adjclose[0].adjclose[k])
            assert.strictEqual(after[k].CloseAdj, r2.indicators.adjclose[0].adjclose[k])
        }
    })

    it('S4 無資料不寫檔、不覆蓋既有檔、不建資料夾', async function() {
        //W12
        server.push(ok200(makeResult(5)))
        await saveData('s4', fx.symbol, o())
        let before = fs.readFileSync(fpOf('s4'), 'utf8')
        let empties = [
            { status: 404, body: bodyErr('Not Found', 'No data found, symbol may be delisted') },
            { status: 200, body: body({ meta: makeResult(1).meta, indicators: { quote: [{}], adjclose: [{}] } }) },
            { status: 400, body: bodyErr('Bad Request', 'Data doesn\'t exist for startDate = 1, endDate = 2') },
        ]
        for (let e of empties) {
            server.reset()
            server.push(e)
            let res = await saveData('s4', fx.symbol, o())
            assert.deepStrictEqual([res.status, res.n, res.first, res.last, res.halted], ['nodata', 0, null, null, false])
            assert.strictEqual(fs.readFileSync(fpOf('s4'), 'utf8'), before)
            server.reset()
            server.push(e)
            let res2 = await saveData('s4new', fx.symbol, o())
            assert.strictEqual(res2.status, 'nodata')
            assert.strictEqual(fs.existsSync(path.join(fdRoot, 's4new')), false)
        }
        assert.deepStrictEqual(fs.readdirSync(path.join(fdRoot, 's4')), [`${fx.code}.json`])
    })

    it('S5 請求失敗不寫檔、不覆蓋既有檔; 429與403用盡重試時halted為true', async function() {
        server.push(ok200(makeResult(5)))
        await saveData('s5', fx.symbol, o())
        let before = fs.readFileSync(fpOf('s5'), 'utf8')
        let cases = [
            [[{ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 500, body: 'd' }], 'httpError', false, 4],
            [[{ status: 429, body: 'x', headers: { 'Retry-After': '120' } }], 'rateLimited', true, 1],
            [[{ status: 403, body: 'a' }, { status: 403, body: 'b' }, { status: 403, body: 'c' }, { status: 403, body: 'd' }], 'blocked', true, 4],
            [[{ status: 400, body: bodyErr('Bad Request', 'x') }], 'badRequest', false, 1],
            [[{ status: 200, body: '<html>x</html>' }, { status: 200, body: '<html>x</html>' }, { status: 200, body: '<html>x</html>' }, { status: 200, body: '<html>x</html>' }], 'invalidResponse', false, 4],
        ]
        for (let [script, kind, halted, n] of cases) {
            server.reset()
            c = setClock(NOW) //前一格之停抓不影響本格
            server.push(...script)
            let { r } = await captureLog(() => saveData('s5', fx.symbol, o()))
            assert.deepStrictEqual([r.status, r.kind, r.halted, r.attempts, r.n], ['failed', kind, halted, n, 0], kind)
            assert.strictEqual(fs.readFileSync(fpOf('s5'), 'utf8'), before, kind)
        }
        //停抓中(前一代號之429): 不送出、不寫檔; 狀態為null, attempts為0
        server.reset()
        c = setClock(NOW)
        server.push({ status: 429, body: 'x', headers: { 'Retry-After': '120' } }, ok200(makeResult(5)))
        let { r: rs, ls } = await captureLog(async () => [await saveData('s5', '5678', o()), await saveData('s5', fx.symbol, o())])
        assert.deepStrictEqual(rs.map((r) => [r.status, r.kind, r.httpStatus, r.attempts, r.halted]), [['failed', 'rateLimited', 429, 1, true], ['failed', 'rateLimited', null, 0, true]])
        assert.deepStrictEqual(ls, ['can not get data for symbol[5678.TA] kind[rateLimited] status[429] code[null] attempts[1]', `can not get data for symbol[${fx.code}] kind[rateLimited] status[null] code[null] attempts[0]`])
        assert.strictEqual(server.reqs().length, 1)
        assert.strictEqual(fs.readFileSync(fpOf('s5'), 'utf8'), before)
        //新名稱之失敗: 不建資料夾
        server.reset()
        c = setClock(NOW)
        server.push({ status: 400, body: 'x' })
        await captureLog(() => saveData('s5new', fx.symbol, o()))
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 's5new')), false)
    })

    it('S6 name須可作為單一資料夾名稱: 無效即拋(先於連網與建夾, 訊息為wsemi之chkPath之分層訊息且不帶輸入值)', async function() {
        let MSG = 'invalid name: must be a single file or folder name (no path separators, not \'.\' or \'..\', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)'
        let MSG_STR = 'invalid name: must be a non-empty string'
        let bads = ['.', '..', '../x', 'a/b', 'a\\b', 'a.', 'a ', 'CON', 'con.txt', 'nul', 'Aux', 'com1', 'COM0', 'lpt9.x', 'conin$', 'CON .x', 'a:b', 'D:', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a\nb', 'a\u001fb', 'SECRET/x'].map((n) => [n, MSG])
        bads.push(['a\u0000b', 'invalid name: must not contain a NUL character'], ['\u0000', 'invalid name: must not contain a NUL character'])
        for (let n of ['', null, undefined, 5, {}, [], ['a'], true]) {
            bads.push([n, MSG_STR])
        }
        for (let [n, msg] of bads) {
            let err = await rejected(saveData(n, fx.symbol, o()))
            assert.strictEqual(err.message, msg, JSON.stringify(n))
        }
        //檢測之次序: name先於代號與嚴格鍵
        assert.strictEqual((await rejected(saveData('', fx.badSymbol, o({ dayStart: 'x' })))).message, MSG_STR)
        assert.strictEqual((await rejected(saveData('..', fx.badSymbol, o({ dayStart: 'x' })))).message, MSG)
        assert.strictEqual((await rejected(saveData('ok', fx.badSymbol, o({ dayStart: 'x' })))).message, fx.MSG_TEST_SYMBOL)
        assert.strictEqual(server.reqs().length, 0)
        assert.strictEqual(fs.existsSync(path.resolve(fdRoot, '../x')), false) //'../x'不會建在fdData之外
        //合法之名稱(含非ASCII)
        for (let n of ['sp100', 'a.b', 'A_b-1', 'com10', 'console', 'a.b.c', '.hidden', 'a..b', 'a b', '台股50', 'x'.repeat(64), 'CONX', 'nul1', ' a', `a${String.fromCharCode(0x3000)}b`]) {
            server.reset()
            server.push(ok200(makeResult(2)))
            let res = await saveData(n, fx.symbol, o())
            assert.strictEqual(res.status, 'saved', n)
            assert.ok(fs.existsSync(path.join(fdRoot, n, `${fx.code}.json`)), n)
        }
    })

    it('S7 代號無效、dayStart無效即拋(先於連網); dayStart有效時為請求之起日並記於檔頭', async function() {
        let err = await rejected(saveData('s7', fx.badSymbol, o()))
        assert.ok(err.message.startsWith('invalid symbol: must be '))
        for (let v of ['2020-1-1', 'x', 5, '2020-02-30', '', {}, true, '2020-01-01T00:00:00']) {
            let e = await rejected(saveData('s7', fx.symbol, o({ dayStart: v })))
            assert.strictEqual(e.message, 'invalid opt.dayStart: must be a date string YYYY-MM-DD')
        }
        for (let [k, v] of [['useEvents', 'x'], ['useOpenBar', 1], ['endpoint', 'ftp://x/']]) {
            let e = await rejected(saveData('s7', fx.symbol, o({ [k]: v })))
            assert.ok(e.message.startsWith(`invalid opt.${k}: must be `), e.message)
        }
        assert.strictEqual(server.reqs().length, 0)
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 's7')), false)
        //有效
        server.push(ok200(makeResult(10, { start: '2020-01-02' })))
        let res = await saveData('s7', fx.symbol, o({ dayStart: '2020-01-05' }))
        assert.strictEqual(res.first, '2020-01-05')
        assert.strictEqual(readJson(fpOf('s7')).dayStart, '2020-01-05')
        assert.ok(server.reqs()[0].url.includes(`period1=${Date.parse('2020-01-05T00:00:00Z') / 1000 - 86400}&`), server.reqs()[0].url)
        //dayStart在未來: 請求之迄日取起日(來源回400無資料 ⇒ nodata)
        server.reset()
        server.push({ status: 400, body: bodyErr('Bad Request', 'Data doesn\'t exist for startDate = 1, endDate = 2') })
        let res2 = await saveData('s7f', fx.symbol, o({ dayStart: '2030-01-01' }))
        assert.strictEqual(res2.status, 'nodata')
        assert.ok(server.reqs()[0].url.includes(`period2=${Date.parse('2030-01-01T00:00:00Z') / 1000 + 2 * 86400}&`), server.reqs()[0].url)
    })

    it('S8 檔名取來源所用之代號: 指數與股別', async function() {
        for (let [s, file] of fx.fileCases) {
            server.reset()
            server.push(ok200(makeResult(2)))
            let res = await saveData('s8', s, o())
            assert.strictEqual(res.fp, fpOf('s8', file))
            assert.ok(fs.existsSync(fpOf('s8', file)), file)
            assert.strictEqual(readJson(fpOf('s8', file)).code, file.replace(/\.json$/, ''))
        }
    })

    it('S9 寫檔失敗以console.log印出路徑與原因之代碼而不拋: status為failed、kind為saveError, 不殘留暫存檔', async function() {
        server.push(ok200(makeResult(3)))
        fs.mkdirSync(fpOf('s9'), { recursive: true }) //目標路徑已是資料夾 ⇒ 無法以檔案取代
        let { r, ls } = await captureLog(() => saveData('s9', fx.symbol, o()))
        assert.deepStrictEqual([r.status, r.kind, r.n], ['failed', 'saveError', 0])
        assert.deepStrictEqual(ls, [`can not save file ${fpOf('s9')} code[EISDIR]`])
        assert.deepStrictEqual(fs.readdirSync(path.join(fdRoot, 's9')), [`${fx.code}.json`])
        assert.ok(fs.statSync(fpOf('s9')).isDirectory())
    })

    it('S10 fdData(寫入目標): 未給為./data; 給了而無效或讀取拋錯即拒(先於連網與建夾, 不改用預設); opt不可讀即拒', async function() {
        //K3之例外〈寫入目標之路徑opt〉(原型: 無效改用預設)
        for (let opt of [undefined, null, {}, { fdData: null }, { fdData: undefined }]) {
            let r = readSave(M, 'saveData', 'n', fx.symbol, opt)
            assert.deepStrictEqual([r.code, r.dayStart, r.fp], [fx.code, '1900-01-01', path.resolve('./data', 'n', `${fx.code}.json`)])
        }
        for (let fdData of ['./x/y', './x', 'D:/x/y', '../up', '/abs', 'a b', '台股', 'console', '.hidden']) { //只取得路徑, 不寫入
            assert.strictEqual(readSave(M, 'saveData', 'n', fx.symbol, { fdData }).fp, path.resolve(fdData, 'n', `${fx.code}.json`), fdData)
        }
        let g = {}
        Object.defineProperty(g, 'fdData', {
            get: () => {
                throw new Error('boom')
            },
        })
        //訊息為wsemi之chkPath之分層訊息(讀取拋錯與非字串同'non-empty string')
        let MSG_STR = 'invalid opt.fdData: must be a non-empty string'
        let bads = [[{ fdData: '' }, MSG_STR], [{ fdData: 5 }, MSG_STR], [{ fdData: false }, MSG_STR], [{ fdData: 'a\u0000b' }, 'invalid opt.fdData: must not contain a NUL character'], [{ fdData: '\u0000' }, 'invalid opt.fdData: must not contain a NUL character'], [{ fdData: {} }, MSG_STR], [{ fdData: ['./x'] }, MSG_STR], [{ fdData: true }, MSG_STR]].map(([x, msg]) => [{ endpoint: server.url, timeInterval: 0, ...x }, msg])
        bads.push([g, MSG_STR])
        for (let [opt, msg] of bads) {
            let err = await rejected(saveData('s10', fx.symbol, opt))
            assert.strictEqual(err.message, msg)
        }
        let p = Proxy.revocable({}, {})
        p.revoke()
        for (let opt of [5, 'x', p.proxy, []]) {
            let err = await rejected(saveData('s10', fx.symbol, opt))
            assert.strictEqual(err.message, 'invalid opt: must be a readable object')
        }
        assert.strictEqual(server.reqs().length, 0)
        assert.strictEqual(fs.existsSync(path.resolve('./data', 's10')), false)
    })

    it('S11 useShowLog: 印出下載與結果', async function() {
        server.push(ok200(makeResult(3)))
        let { ls } = await captureLog(() => saveData('s11', fx.symbol, o({ useShowLog: true })))
        assert.ok(ls.some((l) => l === `get s11 ${fx.code} [1900-01-01] -> [2026-06-16] downloading...`), ls.join(' | '))
        assert.ok(ls.some((l) => l === `get s11 ${fx.code} [1900-01-01] -> [2026-06-16] finish, rows[3] 2020-01-02 ~ 2020-01-04`), ls.join(' | '))
        server.reset()
        server.push({ status: 404, body: bodyErr('Not Found', 'x') })
        let { ls: ls2 } = await captureLog(() => saveData('s11n', fx.symbol, o({ useShowLog: true })))
        assert.ok(ls2.some((l) => l === `get s11n ${fx.code} [1900-01-01] -> [2026-06-16] no data`), ls2.join(' | '))
    })

    it('S12 檔內之日線與downloadData相同(同一份來源), 各列之日期嚴格遞增', async function() {
        let r0 = evResult(20, { start: '2020-01-02' })
        server.push(ok200(r0))
        await saveData('s12', fx.symbol, o())
        let rows = readJson(fpOf('s12')).rows
        server.push(ok200(r0))
        let rows2 = await downloadData(fx.symbol, '1900-01-01', '2026-06-16', o())
        assert.deepStrictEqual(rows, rows2)
    })

    it('S13 檔名: 代號之第一段為Windows保留裝置名者加前綴\'_\'(回傳之fp為實際檔名), 其餘為<代號>.json', async function() {
        //主控裁示甲; W20
        let { saveData: saveY } = createDwdata(YAHOO_MARKET)
        let cases = [['CON', '_CON.json'], ['con.de', '_CON.DE.json'], ['NUL', '_NUL.json'], ['prn', '_PRN.json'], ['AUX', '_AUX.json'], ['COM1', '_COM1.json'], ['LPT9.X', '_LPT9.X.json'], ['COM0', '_COM0.json'],
            ['CONX', 'CONX.json'], ['COM10', 'COM10.json'], ['AUX-B', 'AUX-B.json'], ['XCON', 'XCON.json'], ['BRK-B', 'BRK-B.json'], ['^GSPC', '^GSPC.json'], ['EURUSD=X', 'EURUSD=X.json'], ['M&M.NS', 'M&M.NS.json']]
        for (let [s, file] of cases) {
            server.reset()
            server.push(ok200(makeResult(2)))
            let res = await saveY('s13', s, o())
            assert.strictEqual(res.status, 'saved', s)
            assert.strictEqual(res.fp, fpOf('s13', file), s)
            assert.ok(fs.statSync(res.fp).isFile(), s)
            assert.strictEqual(readJson(res.fp).code, s.toUpperCase()) //檔內之code為代號本身(不含前綴)
        }
        assert.deepStrictEqual(fs.readdirSync(path.join(fdRoot, 's13')).sort(), cases.map((v) => v[1]).sort())
    })

    it('S14 寫入之路徑於呼叫時即轉為絕對路徑: 相對之fdData依呼叫當下之工作目錄, 其後改變工作目錄不影響該次寫入', async function() {
        //W15: 快照含path.resolve後之fp
        let cwd0 = process.cwd()
        let rel = path.relative(cwd0, path.join(fdRoot, 's14rel'))
        let other = path.join(fdRoot, 's14other')
        fs.mkdirSync(other, { recursive: true })
        server.push({ status: 500, body: 'x' }, ok200(makeResult(3)))
        //第1次嘗試失敗後之重試等待時改變工作目錄
        let onTrace = (e) => {
            if (e.type === 'retry') {
                process.chdir(other)
            }
        }
        let res = null
        try {
            res = await saveData('n', fx.symbol, o({ fdData: rel, onTrace }))
        }
        finally {
            process.chdir(cwd0)
        }
        assert.strictEqual(res.status, 'saved')
        assert.strictEqual(res.fp, path.join(fdRoot, 's14rel', 'n', `${fx.code}.json`))
        assert.ok(path.isAbsolute(res.fp))
        assert.ok(fs.existsSync(res.fp))
        assert.deepStrictEqual(fs.readdirSync(other), [])
    })

    it('S15 請求之迄日為UTC之明日: 跨月、跨年、閏年之2月、UTC之日界; 與執行環境之時區無關', async function() {
        //W12: 每次呼叫皆下載自dayStart至UTC之明日; 請求之period2為明日再後2天
        let cases = [ //[現在之時刻, UTC之明日]
            ['2026-01-31T12:00:00.000Z', '2026-02-01'], //跨月
            ['2026-04-30T00:00:00.000Z', '2026-05-01'], //30日之月
            ['2027-02-28T12:00:00.000Z', '2027-03-01'], //平年
            ['2028-02-28T12:00:00.000Z', '2028-02-29'], //閏年
            ['2028-02-29T12:00:00.000Z', '2028-03-01'],
            ['2100-02-28T12:00:00.000Z', '2100-03-01'], //世紀之平年
            ['2000-02-28T12:00:00.000Z', '2000-02-29'], //400年之閏年
            ['2026-12-31T23:59:59.999Z', '2027-01-01'], //跨年, UTC日界前之最後1毫秒
            ['2027-01-01T00:00:00.000Z', '2027-01-02'], //UTC日界起
            ['2026-03-08T00:00:00.000Z', '2026-03-09'], //美東夏令起始日之前一晚(以本機曆法加日者於此差一日)
            ['2026-11-01T00:00:00.000Z', '2026-11-02'], //美東夏令結束日之前一晚
        ]
        let zones = [ //[時區, 2026-01-01之getTimezoneOffset, 2026-07-01之getTimezoneOffset]
            ['Pacific/Kiritimati', -840, -840],
            ['Pacific/Pago_Pago', 660, 660],
            ['America/New_York', 300, 240],
            ['UTC', 0, 0],
        ]
        let tzName0 = Intl.DateTimeFormat().resolvedOptions().timeZone
        let tzEnv0 = process.env.TZ
        try {
            for (let [tz, offJan, offJul] of zones) {
                process.env.TZ = tz
                //前提: 時區確已切換(否則本案分不出誤用本機時間之實作)
                assert.deepStrictEqual([new Date(Date.parse('2026-01-01T00:00:00Z')).getTimezoneOffset(), new Date(Date.parse('2026-07-01T00:00:00Z')).getTimezoneOffset()], [offJan, offJul], tz)
                for (let [iso, tomorrow] of cases) {
                    c = setClock(Date.parse(iso))
                    server.reset()
                    server.push(ok200(makeResult(3, { start: '1999-01-04' }))) //各案之現在皆晚於1999年: 列皆在期間內
                    let res = await saveData('s15', fx.symbol, o())
                    assert.strictEqual(res.status, 'saved', `${tz} ${iso}`)
                    let j = readJson(fpOf('s15'))
                    assert.deepStrictEqual([j.dayStart, j.dayEnd, j.fetchedAt], ['1900-01-01', tomorrow, iso], `${tz} ${iso}`)
                    let p2 = Date.parse(`${tomorrow}T00:00:00Z`) / 1000 + 2 * 86400
                    assert.ok(server.reqs()[0].url.includes(`period2=${p2}&`), `${tz} ${iso} ${server.reqs()[0].url}`)
                }
            }
        }
        finally {
            //還原: 刪除TZ不會使Date回到原時區, 須先設回原時區名; 原本有值者設回原字串
            process.env.TZ = tzEnv0 === undefined ? tzName0 : tzEnv0
            if (tzEnv0 === undefined) {
                delete process.env.TZ
            }
        }
    })

    it('S16 迄日與起日之邊界: 起日為今日、明日(起訖相同)、明日之後; 現在之今日為9999-12-31或超出0000~9999年時迄日取起日; 年份0000~0099不對映為19xx', async function() {
        //W12: 起日晚於UTC之明日者迄日取起日; 來源之列(15、16、17日)只寫期間內者
        c = setClock(Date.parse('2026-06-15T12:00:00Z')) //明日2026-06-16
        let bounds = [ //[dayStart, dayEnd, 寫入之首列日, 末列日]
            ['2026-06-15', '2026-06-16', '2026-06-15', '2026-06-16'],
            ['2026-06-16', '2026-06-16', '2026-06-16', '2026-06-16'], //起訖相同
            ['2026-06-17', '2026-06-17', '2026-06-17', '2026-06-17'],
        ]
        for (let [dayStart, dayEnd, first, last] of bounds) {
            server.reset()
            server.push(ok200(makeResult(3, { start: '2026-06-15' })))
            let res = await saveData('s16', fx.symbol, o({ dayStart }))
            assert.deepStrictEqual([res.status, res.first, res.last, server.reqs().length], ['saved', first, last, 1], dayStart)
            assert.strictEqual(readJson(fpOf('s16')).dayEnd, dayEnd, dayStart)
            let p1 = Date.parse(`${dayStart}T00:00:00Z`) / 1000 - 86400
            let p2 = Date.parse(`${dayEnd}T00:00:00Z`) / 1000 + 2 * 86400
            assert.ok(server.reqs()[0].url.includes(`period1=${p1}&period2=${p2}&`), `${dayStart} ${server.reqs()[0].url}`)
        }
        //迄日與檔頭之fetchedAt取自呼叫開始時之同一時刻(其後時鐘跨過UTC午夜亦然)
        let nCall = 0
        c.clock.now = () => Date.parse(nCall++ === 0 ? '2026-06-15T23:59:59.999Z' : '2026-06-16T00:00:00.000Z')
        server.reset()
        server.push(ok200(makeResult(3, { start: '2026-06-15' })))
        await saveData('s16t', fx.symbol, o())
        let jt = readJson(fpOf('s16t'))
        assert.deepStrictEqual([jt.dayEnd, jt.fetchedAt], ['2026-06-16', '2026-06-15T23:59:59.999Z'])
        //日字串之上限: 明日為9999-12-31時照取(period2夾在來源可回應之最晚)
        c = setClock(Date.parse('9999-12-30T23:59:59.999Z'))
        server.reset()
        server.push({ status: 400, body: bodyErr('Bad Request', 'Data doesn\'t exist for startDate = 1, endDate = 2') })
        await saveData('s16m', fx.symbol, o({ dayStart: '2020-01-05' }))
        assert.strictEqual(server.reqs().length, 1)
        assert.ok(server.reqs()[0].url.includes('&period2=9999999999&'), server.reqs()[0].url)
        //明日不存在(日字串只到9999-12-31): 迄日取起日, 請求仍送出(不因迄日無法表示而不下載)
        for (let iso of ['9999-12-31T12:00:00.000Z', '+010000-01-01T00:00:00.000Z', '-000001-06-15T00:00:00.000Z']) {
            c = setClock(Date.parse(iso))
            server.reset()
            server.push({ status: 400, body: bodyErr('Bad Request', 'Data doesn\'t exist for startDate = 1, endDate = 2') })
            let res = await saveData('s16x', fx.symbol, o({ dayStart: '2020-01-05' }))
            assert.deepStrictEqual([res.status, server.reqs().length], ['nodata', 1], iso)
            let p1 = Date.parse('2020-01-05T00:00:00Z') / 1000 - 86400
            let p2 = Date.parse('2020-01-05T00:00:00Z') / 1000 + 2 * 86400
            assert.ok(server.reqs()[0].url.includes(`period1=${p1}&period2=${p2}&`), `${iso} ${server.reqs()[0].url}`)
        }
        //年份0000~0099: 明日仍在同一世紀(以useShowLog之訊息觀察迄日; 此時請求之期間在來源可回應範圍外, 不送出請求)
        for (let [iso, tomorrow] of [['0000-02-28T12:00:00.000Z', '0000-02-29'], ['0050-12-31T12:00:00.000Z', '0051-01-01'], ['0099-12-31T12:00:00.000Z', '0100-01-01']]) {
            c = setClock(Date.parse(iso))
            server.reset()
            let { r, ls } = await captureLog(() => saveData('s16y', fx.symbol, o({ dayStart: '0000-01-01', useShowLog: true })))
            assert.strictEqual(r.status, 'nodata', iso)
            assert.strictEqual(server.reqs().length, 0, iso)
            assert.ok(ls.includes(`get s16y ${fx.code} [0000-01-01] -> [${tomorrow}] downloading...`), `${iso} ${JSON.stringify(ls)}`)
        }
    })

    it('S17 name或fdData為純空白: 兩入口皆於連網與建夾之前拒絕, 不寫到名稱為空白之資料夾', async function() {
        //W12; 假伺服器不給資料(回410), 故未拒絕時亦不會寫檔
        let wide = String.fromCharCode(0x3000)
        let cases = []
        for (let v of [' ', '   ', '\t', wide, String.fromCharCode(0xa0), String.fromCharCode(0xfeff)]) {
            cases.push([v, o(), 'invalid name: must be a non-blank string'], ['s17', o({ fdData: v }), 'invalid opt.fdData: must be a non-blank string'])
        }
        for (let fdData of [`./test/_tmp/${wide}`, './test/_tmp/  ', './test/_tmp/ /b', 'C:  ', `./${wide}/x`]) {
            cases.push(['s17', o({ fdData }), 'invalid opt.fdData: must not contain a blank path segment'])
        }
        for (let [name, opt, msg] of cases) {
            assert.strictEqual((await rejected(saveData(name, fx.symbol, opt))).message, msg)
            assert.throws(() => readSave(M, 'syncData', name, fx.symbol, opt), (err) => err.message === msg)
        }
        assert.strictEqual(server.reqs().length, 0)
        //首尾或中間帶空白之名稱、空之段(連續之分隔字元)照收(只取得路徑, 不寫入)
        for (let fdData of [' a', 'a b', `a${wide}b`, './a b/c', 'a//b', './']) {
            assert.strictEqual(readSave(M, 'syncData', 's17', fx.symbol, o({ fdData })).fp, path.resolve(fdData, 's17', `${fx.code}.json`), JSON.stringify(fdData))
        }
    })

    it('S19 fdData含不成對之代理碼元(無法以UTF-8表示, 寫入會落到另一個名稱): 兩入口皆於連網與建夾之前拒絕; 成對者(如表情符號)照收', async function() {
        //W12; 假伺服器不給資料(回410), 故未拒絕時亦不會寫檔
        let msg = 'invalid opt.fdData: must not contain a lone surrogate'
        for (let u of ['\uD800', '\uDC00', 'a\uD83D', '\uDE00b', '\uDE00\uD83D']) {
            for (let fdData of [`./test/_tmp/${u}`, `./test/_tmp/${u}/y`]) {
                assert.strictEqual((await rejected(saveData('s19', fx.symbol, o({ fdData })))).message, msg, JSON.stringify(fdData))
                assert.throws(() => syncData('s19', fx.symbol, o({ fdData })), (err) => err.message === msg, JSON.stringify(fdData))
            }
        }
        assert.strictEqual(server.reqs().length, 0)
        let fdData = './test/_tmp/\uD83D\uDE00'
        assert.strictEqual(readSave(M, 'saveData', 's19', fx.symbol, o({ fdData })).fp, path.resolve(fdData, 's19', `${fx.code}.json`))
    })

    it('S18 fdData含Windows保留裝置名或尾端為點或空白之名稱(Windows): 兩入口皆於連網與建夾之前拒絕', async function() {
        //W12; 假伺服器不給資料(回410), 故未拒絕時亦不會寫檔
        if (process.platform !== 'win32') {
            this.skip()
        }
        let msg = 'invalid opt.fdData: must not contain a name that is reserved on Windows or ends with a dot or space'
        for (let seg of ['con', 'NUL', 'com1', 'aux', 'x.', 'x ']) {
            for (let fdData of [`./test/_tmp/${seg}`, `./test/_tmp/${seg}/y`]) {
                assert.strictEqual((await rejected(saveData('s18', fx.symbol, o({ fdData })))).message, msg, fdData)
                assert.throws(() => readSave(M, 'syncData', 's18', fx.symbol, o({ fdData })), (err) => err.message === msg, fdData)
            }
        }
        assert.strictEqual(server.reqs().length, 0)
        //.與..為相對路徑之段; 帶副檔名或僅以保留名起首者不在此限(只取得路徑, 不寫入)
        for (let fdData of ['.', '..', './', '../..', './a.b/c', 'com10', 'a/conx', 'nul.d']) {
            assert.strictEqual(readSave(M, 'saveData', 's18', fx.symbol, o({ fdData })).fp, path.resolve(fdData, 's18', `${fx.code}.json`), fdData)
        }
    })

})
