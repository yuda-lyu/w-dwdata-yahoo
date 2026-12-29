import assert from 'assert'
import fs from 'fs'
import path from 'path'
import vm from 'vm'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { makeView } from '../src/opts.mjs'
import { readFetchOpts, getFetchOpts } from '../src/requestChart.mjs'
import { ENDPOINT, readDownloadStrict, readDownloadRun } from '../src/downloadData.mjs'
import { readSaveStrict } from '../src/saveData.mjs'
import { TIME_SYNC_INTERVAL, readSyncInterval } from '../src/syncData.mjs'
import { checkMarket, readDownload, readSave } from '../src/createDwdata.mjs'
import fx from './tools/fixture.mjs'


//規格: sgud/rule/rulebook.md 之 W9(選項之檢測: 執行參數無效改用預設, 決定資料口徑者無效即拋, 整數類接受數字字串, 訊息不帶輸入值)、W15(opt本身與快照: wsemi之getOptReader, 每入口一次、各鍵讀一次、只讀自有屬性、讀取拋錯即無效; V4丙)

let MSG_OPT = 'invalid opt: must be a readable object'

let rdOf = (opt, keys = []) => getOptReader('test', opt, { keys })

//fo, 請求之選項(rd.int之接線; count之預設3)
let fo = (opt) => readFetchOpts(rdOf(opt))

//si, 同步間隔(rd.int之接線; timer且min 1, 預設6小時)
let si = (opt) => readSyncInterval(rdOf(opt))

//revoked, 已撤銷之Proxy(讀取即拋錯)
let revoked = () => {
    let p = Proxy.revocable({}, {})
    p.revoke()
    return p.proxy
}

//getterThrows, 某鍵之存取器拋錯
let getterThrows = (k) => {
    let o = {}
    Object.defineProperty(o, k, {
        enumerable: true,
        get: () => {
            throw new Error('boom SECRET')
        },
    })
    return o
}

//nonPlain, 非一般物件或不可讀之opt(V4)
let nonPlain = () => {
    let getProtoThrows = new Proxy({}, {
        getPrototypeOf: () => {
            throw new Error('boom')
        },
    })
    class K {}
    return [5, 0, '', 'x', true, false, [], [1], () => {}, new Date(), new K(), new Map(), Object.create({}), revoked(), getProtoThrows, 1n, Symbol('s')]
}

let DEF_FO = { retryTimes: 3, timeRetry: 1000, timeRetryMax: 60000, timeRequest: 30000, timeInterval: 700 }


describe('unit-opts', function() {

    it('O1 整數類執行參數(rd.int之接線): 未給(undefined、null)用預設; 有效之數字與數字字串轉為數值(cint); -0以0計', function() {
        //W9: 整數類以iseint判定、cint取值, -0得0
        let rt = (v) => fo({ retryTimes: v }).retryTimes
        assert.strictEqual(fo({}).retryTimes, 3)
        assert.strictEqual(rt(undefined), 3)
        assert.strictEqual(rt(null), 3)
        assert.strictEqual(rt(5), 5)
        assert.strictEqual(rt('5'), 5)
        assert.strictEqual(rt(' 50 '), 50)
        assert.strictEqual(rt('1e3'), 1000)
        assert.strictEqual(rt('007'), 7)
        assert.strictEqual(rt('5.0'), 5)
        assert.strictEqual(typeof rt('5'), 'number')
        assert.strictEqual(Object.is(rt(-0), 0), true)
        assert.strictEqual(Object.is(rt('-0'), 0), true)
        assert.strictEqual(rt(0), 0) //0為有效值, 不被當成未給
        assert.strictEqual(fo({ timeRetry: '2147483647' }).timeRetry, 2147483647)
        assert.strictEqual(si({ timeSyncInterval: '60000' }), 60000)
    })

    it('O2 整數類執行參數: 給了而無效或讀取拋錯改用預設(不拋): 非整數、Infinity、NaN、0x10、負數、布林、物件、超出範圍', function() {
        assert.strictEqual(TIME_SYNC_INTERVAL, 21600000)
        for (let v of [1.5, Infinity, -Infinity, NaN, '0x10', '1.5', 'x', '', ' ', -1, true, false, {}, [], [3], () => 3, 10n, 0, 2147483648, '2147483648']) {
            assert.strictEqual(si({ timeSyncInterval: v }), TIME_SYNC_INTERVAL, String(typeof v))
        }
        assert.strictEqual(si(getterThrows('timeSyncInterval')), TIME_SYNC_INTERVAL)
        //範圍之界線
        assert.strictEqual(si({ timeSyncInterval: 1 }), 1)
        assert.strictEqual(si({ timeSyncInterval: 2147483647 }), 2147483647)
        assert.strictEqual(fo({ timeRetry: 0 }).timeRetry, 0)
        assert.strictEqual(fo({ retryTimes: 4294967295 }).retryTimes, 4294967295)
        assert.strictEqual(fo({ retryTimes: 4294967296 }).retryTimes, 3)
    })

    it('O3 opt本身(V4丙): undefined與null視為未給; 有嚴格鍵之入口於最前拒非一般物件或不可讀者(先於代號、日期與name之檢測); 無嚴格鍵者(執行參數)視為未給而取預設', function() {
        //使用者2026-11-30裁示丙: 一般之鍵視為未給, 讀嚴格鍵之函數拒之
        let M = checkMarket(fx.market)
        let px = new Proxy({}, {})
        for (let v of [undefined, null, {}, Object.create(null), px, vm.runInNewContext('({})')]) {
            readDownload(M, fx.symbol, '2020-01-01', '2020-01-02', v) //不拋(他realm之一般物件亦為一般物件; wsemi之isPlainObj)
            readSave(M, 'saveData', 'n', fx.symbol, v)
            readSave(M, 'syncData', 'n', fx.symbol, v)
        }
        assert.strictEqual(getFetchOpts(vm.runInNewContext('({ retryTimes: 5 })')).retryTimes, 5)
        for (let v of nonPlain()) {
            //其他參數亦無效時, 先報opt
            assert.throws(() => readDownload(M, fx.badSymbol, 'x', 'x', v), (err) => err.message === MSG_OPT, typeof v)
            assert.throws(() => readSave(M, 'saveData', '', fx.badSymbol, v), (err) => err.message === MSG_OPT, typeof v)
            assert.throws(() => readSave(M, 'syncData', '', fx.badSymbol, v), (err) => err.message === MSG_OPT, typeof v)
            //執行參數: 視為未給, 全取預設, 不拋
            assert.deepStrictEqual(getFetchOpts(v), DEF_FO, typeof v)
            //嚴格鍵: 讀之即拒
            assert.throws(() => readDownloadStrict(rdOf(v)), (err) => err.message === MSG_OPT, typeof v)
        }
        //非一般物件上之同名鍵不被讀取(函數、陣列、類別實例)
        let f = () => {}
        f.retryTimes = 5
        let a = []
        a.retryTimes = 5
        class K {
            constructor() {
                this.retryTimes = 5
            }
        }
        for (let v of [f, a, new K()]) {
            assert.strictEqual(getFetchOpts(v).retryTimes, 3)
        }
    })

    it('O4 嚴格鍵(rd.strict之接線): 未給用預設; 有效原樣回傳; 給了而無效或讀取拋錯即拋, 訊息固定且不帶輸入值', function() {
        let st = (opt) => readDownloadStrict(rdOf(opt))
        assert.deepStrictEqual(st({}), { endpoint: ENDPOINT, useEvents: false, useOpenBar: false })
        assert.deepStrictEqual(st(undefined), { endpoint: ENDPOINT, useEvents: false, useOpenBar: false })
        assert.deepStrictEqual(st({ useEvents: null, useOpenBar: undefined }), { endpoint: ENDPOINT, useEvents: false, useOpenBar: false })
        assert.strictEqual(st({ useEvents: true }).useEvents, true)
        assert.strictEqual(st({ useOpenBar: true }).useOpenBar, true)
        for (let k of ['useEvents', 'useOpenBar']) {
            for (let v of ['SECRET-VALUE-xyz', 1, 0, 'true', {}, []]) {
                assert.throws(() => st({ [k]: v }), (err) => {
                    assert.strictEqual(err.message, `invalid opt.${k}: must be a boolean`)
                    return true
                })
            }
            //讀取拋錯(存取器)即拋(V11)
            assert.throws(() => st(getterThrows(k)), (err) => err.message === `invalid opt.${k}: must be a boolean`)
        }
        //dayStart(readSaveStrict)
        let ss = (opt) => readSaveStrict(rdOf(opt))
        assert.deepStrictEqual(ss({}), { dayStart: '1900-01-01', fdData: './data' })
        assert.strictEqual(ss({ dayStart: '2020-01-05' }).dayStart, '2020-01-05')
        for (let v of ['2020-1-1', 'SECRET', 5, {}]) {
            assert.throws(() => ss({ dayStart: v }), (err) => err.message === 'invalid opt.dayStart: must be a date string YYYY-MM-DD')
        }
        assert.throws(() => ss(getterThrows('dayStart')), (err) => err.message === 'invalid opt.dayStart: must be a date string YYYY-MM-DD')
    })

    it('O5 getFetchOpts: 預設值、數字字串轉數值、無效改用預設(逐鍵); timeRequest之範圍1~300000; opt非一般物件或不可讀視為未給(V4丙)', function() {
        assert.deepStrictEqual(getFetchOpts({}), DEF_FO)
        assert.deepStrictEqual(getFetchOpts(), DEF_FO)
        assert.deepStrictEqual(getFetchOpts(null), DEF_FO)
        assert.deepStrictEqual(getFetchOpts({ retryTimes: '5', timeRetry: ' 10 ', timeRetryMax: 20, timeRequest: '40', timeInterval: '0' }), { retryTimes: 5, timeRetry: 10, timeRetryMax: 20, timeRequest: 40, timeInterval: 0 })
        assert.deepStrictEqual(getFetchOpts({ retryTimes: 0 }).retryTimes, 0)
        //無效逐鍵改用預設, 不影響其他鍵
        let bad = getFetchOpts({ retryTimes: -1, timeRetry: 1.5, timeRetryMax: '0x10', timeRequest: 0, timeInterval: Infinity })
        assert.deepStrictEqual(bad, DEF_FO)
        assert.deepStrictEqual(getFetchOpts({ retryTimes: 2, timeRequest: -5 }), { ...DEF_FO, retryTimes: 2 })
        //timeRequest之上限300000(同Node內建fetch之標頭與本體之預設逾時)
        assert.strictEqual(getFetchOpts({ timeRequest: 300000 }).timeRequest, 300000)
        assert.strictEqual(getFetchOpts({ timeRequest: 1 }).timeRequest, 1)
        assert.strictEqual(getFetchOpts({ timeRequest: 300001 }).timeRequest, 30000)
        assert.strictEqual(getFetchOpts({ timeRequest: 2147483647 }).timeRequest, 30000)
        //讀取拋錯之鍵改用預設(執行參數), 其他鍵不受影響
        let g = getterThrows('timeRetry')
        g.retryTimes = 1
        assert.deepStrictEqual(getFetchOpts(g), { ...DEF_FO, retryTimes: 1 })
        //opt不可讀: 視為未給(無嚴格鍵, 不拋)
        assert.deepStrictEqual(getFetchOpts(revoked()), DEF_FO)
    })

    it('O6 快照(入口之讀取函數): 各鍵只讀一次、只讀自有屬性(不讀繼承鍵)、Proxy只經getOwnPropertyDescriptor; 不改寫opt', function() {
        //V11、V9
        let M = checkMarket(fx.market)
        let n = 0
        let opt = {}
        Object.defineProperty(opt, 'useEvents', {
            enumerable: true,
            get: () => {
                n++
                return true
            },
        })
        let s = readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', opt)
        assert.strictEqual(n, 1)
        assert.strictEqual(s.useEvents, true)
        assert.deepStrictEqual(Object.keys(opt), ['useEvents'])
        //只讀自有屬性: Object.prototype被加鍵亦不讀
        Object.prototype.endpoint = 'http://other.example/' // eslint-disable-line no-extend-native
        Object.prototype.useEvents = true // eslint-disable-line no-extend-native
        try {
            let r = readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', {})
            assert.deepStrictEqual([r.endpoint, r.useEvents], [ENDPOINT, false])
        }
        finally {
            delete Object.prototype.endpoint
            delete Object.prototype.useEvents
        }
        //Proxy: 只經getOwnPropertyDescriptor取值(get陷阱不被諮詢; wsemi 1.9.91之getOptReader)
        let px = new Proxy({ useEvents: true }, {
            get: () => {
                throw new Error('boom')
            },
        })
        assert.strictEqual(readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', px).useEvents, true)
        //getOwnPropertyDescriptor陷阱拋錯: 該鍵為讀取拋錯(嚴格鍵即拒)
        let px2 = new Proxy({}, {
            getOwnPropertyDescriptor: (t, k) => {
                if (k === 'useEvents') {
                    throw new Error('boom')
                }
                return undefined
            },
        })
        assert.throws(() => readDownload(M, fx.symbol, '2020-01-02', '2020-01-03', px2), (err) => err.message === 'invalid opt.useEvents: must be a boolean')
    })

    it('O7 makeView: 只能讀optKeys所列之鍵; rd為執行參數之讀法(讀取拋錯改用預設), strict為嚴格讀法(讀取拋錯即拋); opt非一般物件時strict即拒', function() {
        let opt = getterThrows('x')
        opt.board = 'TB'
        opt.n = '5'
        let rd = rdOf(opt, ['board', 'x', 'n', 'endpoint'])
        let v = makeView(rd, ['board', 'x', 'n'])
        assert.ok(Object.isFrozen(v))
        assert.strictEqual(v.strict('board', null, (s) => s === 'TA' || s === 'TB', 'x'), 'TB')
        assert.throws(() => v.strict('x', null, () => true, 'a thing'), (err) => err.message === 'invalid opt.x: must be a thing')
        assert.strictEqual(v.rd('x', 'dflt', () => true, 'a thing', 'dflt'), 'dflt')
        assert.strictEqual(v.rd.read('x'), undefined)
        assert.strictEqual(v.rd.read('board'), 'TB')
        assert.strictEqual(v.rd.int('n', 1, { use: 'count' }, 'x'), 5)
        assert.deepStrictEqual([v.rd.status('board'), v.rd.status('x'), v.rd.opt, v.rd.debug, v.rd.funLog], ['given', 'unreadable', 'object', false, null])
        //未宣告之鍵(含讀取函數已讀者)
        let MSG_KEYS = 'invalid market.optKeys: must include every key read by normalizeSymbol'
        for (let k of ['endpoint', 'other', 5]) {
            assert.throws(() => v.strict(k, null, () => true, 'x'), (err) => err.message === MSG_KEYS)
            assert.throws(() => v.rd(k, null, () => true, 'x', 'x'), (err) => err.message === MSG_KEYS)
            assert.throws(() => v.rd.read(k), (err) => err.message === MSG_KEYS)
            assert.throws(() => v.rd.int(k, 1, { use: 'count' }, 'x'), (err) => err.message === MSG_KEYS)
            assert.throws(() => v.rd.status(k), (err) => err.message === MSG_KEYS)
        }
        //opt非一般物件: strict即拒, rd取預設
        let v2 = makeView(rdOf(5), ['board'])
        assert.throws(() => v2.strict('board', null, () => true, 'x'), (err) => err.message === MSG_OPT)
        assert.strictEqual(v2.rd('board', 'TA', () => true, 'x', 'TA'), 'TA')
        assert.strictEqual(v2.rd.opt, 'invalid')
    })

    it('O8 opt.debug: 無效或讀取拋錯之執行參數經funLog警告(固定詞彙, 不含輸入值); debug未給不警告', function() {
        getOptReader.resetWarned()
        let logs = []
        let opt = getterThrows('timeRetry')
        opt.retryTimes = 'SECRET-x'
        opt.debug = true
        opt.funLog = (msg, info) => logs.push([msg, info.reason])
        let r = readFetchOpts(getOptReader('w-dwdata-yahoo-test o8', opt, { keys: ['retryTimes', 'timeRetry'] }))
        assert.deepStrictEqual([r.retryTimes, r.timeRetry], [3, 1000])
        assert.deepStrictEqual(logs, [
            ['[w-dwdata-yahoo-test o8] invalid opt.retryTimes: must be a non-negative integer, using default 3', 'invalid'],
            ['[w-dwdata-yahoo-test o8] invalid opt.timeRetry: must be a non-negative integer, using default 1000', 'unreadable'],
        ])
        assert.ok(logs.every((l) => !l[0].includes('SECRET')))
        //debug未給: 不警告
        getOptReader.resetWarned()
        let logs2 = []
        assert.strictEqual(readFetchOpts(getOptReader('w-dwdata-yahoo-test o8b', { retryTimes: 'x', funLog: (m) => logs2.push(m) })).retryTimes, 3)
        assert.deepStrictEqual(logs2, [])
        getOptReader.resetWarned()
    })

    it('O10 onTrace: 函數原樣取用; 未給為null; 給了而非函數或讀取拋錯改用預設null, opt.debug為true時警告(不含輸入值)', function() {
        //W9
        let of = (opt, tag) => readDownloadRun(getOptReader(tag, opt, { keys: ['onTrace'] })).onTrace
        let f = () => {}
        assert.ok(of({ onTrace: f }, 'o10a') === f)
        for (let opt of [undefined, {}, { onTrace: undefined }, { onTrace: null }]) {
            assert.strictEqual(of(opt, 'o10b'), null)
        }
        getOptReader.resetWarned()
        let logs = []
        let funLog = (msg, info) => logs.push([msg, info.reason])
        assert.strictEqual(of({ onTrace: 'SECRET', debug: true, funLog }, 'o10c'), null)
        let bad = getterThrows('onTrace')
        bad.debug = true
        bad.funLog = funLog
        assert.strictEqual(of(bad, 'o10d'), null)
        assert.deepStrictEqual(logs, [
            ['[o10c] invalid opt.onTrace: must be a function, using default null', 'invalid'],
            ['[o10d] invalid opt.onTrace: must be a function, using default null', 'unreadable'],
        ])
        //有效或未給者不警告; debug未給者不警告
        logs = []
        of({ onTrace: f, debug: true, funLog }, 'o10e')
        of({ debug: true, funLog }, 'o10f')
        assert.strictEqual(of({ onTrace: 5, funLog }, 'o10g'), null)
        assert.deepStrictEqual(logs, [])
        getOptReader.resetWarned()
    })

    it('O9 整數選項之範圍同README選項表所列: 兩端為有效, 超出即改用預設', function() {
        //README〈Options〉: 各整數選項之說明含「<下限> ~ <上限> 之整數」, 預設見同列
        let text = fs.readFileSync(path.resolve('./README.md'), 'utf8')
        let table = text.slice(text.indexOf('\n## Options'), text.indexOf('\n## saveData')).split('\n')
        let ranges = {
            retryTimes: [0, 4294967295],
            timeRetry: [0, 2147483647],
            timeRetryMax: [0, 2147483647],
            timeRequest: [1, 300000],
            timeInterval: [0, 2147483647],
            timeSyncInterval: [1, 2147483647],
        }
        for (let [k, [min, max]] of Object.entries(ranges)) {
            let def = k === 'timeSyncInterval' ? TIME_SYNC_INTERVAL : DEF_FO[k]
            let get = (v) => (k === 'timeSyncInterval' ? si({ [k]: v }) : fo({ [k]: v })[k])
            assert.deepStrictEqual([get(min), get(max), get(min - 1), get(max + 1)], [min, max, def, def], k)
            let c = table.map((l) => l.split('|').map((v) => v.trim())).filter((v) => v[1] === `\`${k}\``)
            assert.strictEqual(c.length, 1, k)
            assert.strictEqual(c[0][2], String(def), k)
            assert.ok(c[0][4].includes(`${min} ~ ${max} 之整數`), `${k}: ${c[0][4]}`)
        }
    })

})
