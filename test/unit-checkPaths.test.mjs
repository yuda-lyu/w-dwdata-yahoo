import assert from 'assert'
import { MSG_NAME, isPathRoot, isPathName, checkName, readFdData, fileNameOf } from '../src/checkPaths.mjs'
import { snapOpt } from '../src/opts.mjs'
import { toYahooSymbol } from '../src/yahooSymbol.mjs'


//規格: sgud/rule/rulebook.md 之 W12(name)、W9與K3例外〈寫入目標之路徑opt〉(fdData)、W20(檔名對應)

let MSG_FD = 'invalid opt.fdData: must be a non-empty string without NUL characters'


describe('unit-checkPaths', function() {

    it('C1 name(一段之名稱): 非空字串、不含NUL與路徑分隔字元、不為.與..、Windows之嚴格規則; 無效即拋固定訊息', function() {
        let goods = ['sp100', 'a.b', 'A_b-1', 'com10', 'console', '.hidden', 'a..b', 'a b', '台股50', 'x'.repeat(64), 'CONX', 'nul1']
        let bads = ['', '.', '..', '../x', 'a/b', 'a\\b', 'a.', 'a ', 'CON', 'con.txt', 'nul', 'Aux', 'com1', 'COM0', 'lpt9.x', 'conin$', 'CON .x', 'a:b', 'D:', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a\nb', 'a\u0000b', 'a\u001fb', null, undefined, 5, {}, [], ['a'], true]
        for (let n of goods) {
            assert.strictEqual(isPathName(n), true, n)
            checkName(n)
        }
        for (let n of bads) {
            assert.strictEqual(isPathName(n), false, JSON.stringify(n))
            assert.throws(() => checkName(n), (err) => err.message === MSG_NAME, JSON.stringify(n))
        }
    })

    it('C2 fdData之判定: 非空字串且不含NUL(可含分隔字元與..)', function() {
        for (let v of ['./data', 'D:/x/y', '../up', '/abs', 'a b', '台股', 'con']) {
            assert.strictEqual(isPathRoot(v), true, v)
        }
        for (let v of ['', 'a\u0000b', '\u0000', null, undefined, 5, {}, [], ['./x'], true]) {
            assert.strictEqual(isPathRoot(v), false, JSON.stringify(v))
        }
    })

    it('C3 readFdData(快照之嚴格鍵): 未給為./data; 給了而無效或讀取拋錯即拋固定訊息, 不改用預設', function() {
        let sn = (opt) => snapOpt(opt, ['fdData'])
        assert.strictEqual(readFdData(sn({})), './data')
        assert.strictEqual(readFdData(sn(undefined)), './data')
        assert.strictEqual(readFdData(sn({ fdData: null })), './data')
        assert.strictEqual(readFdData(sn({ fdData: './x' })), './x')
        let g = {}
        Object.defineProperty(g, 'fdData', {
            get: () => {
                throw new Error('boom')
            },
        })
        for (let opt of [{ fdData: '' }, { fdData: 5 }, { fdData: 'a\u0000b' }, { fdData: false }, g]) {
            assert.throws(() => readFdData(sn(opt)), (err) => err.message === MSG_FD)
        }
    })

    it('C4 檔名: 第一段為保留裝置名者加前綴_(含大小寫與加副檔名者), 其餘為<代號>.json', function() {
        let cases = [
            ['CON', '_CON.json'], ['CON.DE', '_CON.DE.json'], ['PRN', '_PRN.json'], ['AUX', '_AUX.json'], ['NUL', '_NUL.json'], ['COM1', '_COM1.json'], ['COM9', '_COM9.json'], ['COM0', '_COM0.json'], ['LPT1', '_LPT1.json'], ['LPT0.X', '_LPT0.X.json'],
            ['CONX', 'CONX.json'], ['COM10', 'COM10.json'], ['XCON', 'XCON.json'], ['CON-B', 'CON-B.json'], ['AAPL', 'AAPL.json'], ['^GSPC', '^GSPC.json'], ['2330.TW', '2330.TW.json'], ['EURUSD=X', 'EURUSD=X.json'], ['M&M.NS', 'M&M.NS.json'],
        ]
        for (let [c, f] of cases) {
            assert.strictEqual(fileNameOf(c), f, c)
        }
    })

    it('C5 檔名之窮舉(防禦分支之等價): 通用代號規則之字元集內, 長度1~4之全部代號之檔名皆合isFileName之嚴格規則(加前綴後必合)', function() {
        //fileNameOf之第二次驗證不會失敗: 窮舉證據(字元集A、C、O、N、U、L、P、R、X、1、9、^、&、.、-、=)
        let CH = ['A', 'C', 'O', 'N', 'U', 'L', 'P', 'R', 'X', '1', '9', '^', '&', '.', '-', '=']
        let n = 0
        let pre = 0
        let walk = (s) => {
            if (s.length > 0) {
                let c = toYahooSymbol(s)
                if (c !== null) {
                    n++
                    let f = fileNameOf(c)
                    assert.ok(isPathName(f), f)
                    if (f.startsWith('_')) {
                        pre++
                    }
                }
            }
            if (s.length < 4) {
                for (let ch of CH) {
                    walk(s + ch)
                }
            }
        }
        walk('')
        assert.ok(n > 10000, String(n))
        assert.ok(pre > 0, String(pre))
    })

})
