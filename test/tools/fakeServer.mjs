import http from 'http'
import zlib from 'zlib'


//假來源伺服器(本機, 埠由作業系統配發): 依腳本依序回應; 腳本用完後回410(使多出之請求現形)
//腳本元素(擇一):
//- { status, body, headers }: body為字串時以text/html回應, 否則以JSON回應; headers之值可為陣列(同名標頭送多行, 如兩個Retry-After)
//- { hang: true }: 不回應(逾時之案, 由end結束)
//- { destroy: true }: 不回應而直接切斷連線
//- { raw, status, headers }: 原始位元組(Buffer)原樣送出(BOM、壞gzip等), 標頭只用給定者
//- { gzip, status }: 以gzip壓縮之JSON(Content-Encoding: gzip)
//- { partial, status, headers, cut }: 送出標頭與部分本體(Content-Length大於實際), cut為true時隨即切斷連線, 否則懸置(由end結束)
//- { location, status }: 轉址(location為null時不帶Location標頭)
//- { empty, status }: 無本體(如204)
//各請求之紀錄: { url, headers, rawHeaders }
let createFakeServer = async (opt = {}) => {
    let host = opt.host || '127.0.0.1'
    let st = { script: [], reqs: [], hung: [] }
    let server = http.createServer((req, res) => {
        st.reqs.push({ url: req.url, headers: req.headers, rawHeaders: req.rawHeaders })
        let s = st.script.length > 0 ? st.script.shift() : { status: 410, body: 'script empty' }
        if (s.hang) {
            st.hung.push(res)
            return
        }
        if (s.destroy) {
            req.socket.destroy()
            return
        }
        if (s.location !== undefined) {
            res.writeHead(s.status || 302, s.location === null ? {} : { Location: s.location })
            res.end()
            return
        }
        if (s.raw !== undefined) {
            res.writeHead(s.status || 200, s.headers || {})
            res.end(s.raw)
            return
        }
        if (s.gzip !== undefined) {
            let buf = zlib.gzipSync(Buffer.from(JSON.stringify(s.gzip), 'utf8'))
            res.writeHead(s.status || 200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': String(buf.length) })
            res.end(buf)
            return
        }
        if (s.partial !== undefined) {
            res.writeHead(s.status || 200, { 'Content-Type': 'application/json', 'Content-Length': '100000', ...(s.headers || {}) })
            res.write(s.partial)
            if (s.cut) {
                setImmediate(() => {
                    req.socket.destroy()
                })
            }
            else {
                st.hung.push(res)
            }
            return
        }
        if (s.empty) {
            res.writeHead(s.status || 204, s.headers || {})
            res.end()
            return
        }
        let isText = typeof s.body === 'string'
        let text = isText ? s.body : JSON.stringify(s.body)
        res.writeHead(s.status, { 'Content-Type': isText ? 'text/html' : 'application/json', ...(s.headers || {}) })
        res.end(text)
    })
    await new Promise((resolve) => server.listen(0, host, resolve))
    let port = server.address().port
    let origin = host.includes(':') ? `http://[${host}]:${port}` : `http://${host}:${port}`
    return {
        port,
        origin,
        url: `${origin}/v8/finance/chart/`,
        reqs: () => st.reqs,
        push: (...specs) => {
            st.script.push(...specs)
        },
        reset: () => {
            st.script = []
            st.reqs = []
        },
        end: () => {
            for (let res of st.hung) {
                res.destroy()
            }
            st.hung = []
        },
        close: async () => {
            for (let res of st.hung) {
                res.destroy()
            }
            server.closeAllConnections()
            await new Promise((resolve) => server.close(resolve))
        },
    }
}


export default createFakeServer
