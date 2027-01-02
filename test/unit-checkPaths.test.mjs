import assert from 'assert'
import chkPath from 'wsemi/src/chkPath.mjs'
import { fileNameOf } from '../src/checkPaths.mjs'
import { toYahooSymbol } from '../src/yahooSymbol.mjs'


//規格: sgud/rule/rulebook.md 之 W20(檔名對應); 判定取wsemi之chkPath(name與fdData之檢測見api-saveData之S6、S10、S17~S19)


describe('unit-checkPaths', function() {

    it('C4 檔名: 第一段為保留裝置名者加前綴_(含大小寫與加副檔名者), 其餘為<代號>.json', function() {
        let cases = [
            ['CON', '_CON.json'], ['CON.DE', '_CON.DE.json'], ['PRN', '_PRN.json'], ['AUX', '_AUX.json'], ['NUL', '_NUL.json'], ['COM1', '_COM1.json'], ['COM9', '_COM9.json'], ['COM0', '_COM0.json'], ['LPT1', '_LPT1.json'], ['LPT0.X', '_LPT0.X.json'],
            ['CONX', 'CONX.json'], ['COM10', 'COM10.json'], ['XCON', 'XCON.json'], ['CON-B', 'CON-B.json'], ['AAPL', 'AAPL.json'], ['^GSPC', '^GSPC.json'], ['2330.TW', '2330.TW.json'], ['EURUSD=X', 'EURUSD=X.json'], ['M&M.NS', 'M&M.NS.json'],
        ]
        for (let [c, f] of cases) {
            assert.strictEqual(fileNameOf(c), f, c)
        }
    })

    it('C5 檔名之窮舉(防禦分支之等價): 通用代號規則之字元集內, 長度1~4之全部代號之檔名皆合chkPath之一段之規則(加前綴後必合)', function() {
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
                    assert.strictEqual(chkPath(f, 'f', { segment: true }), '', f)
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
