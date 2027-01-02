import { realTimers } from 'w-dwdata-source/src/WDwdataSource.mjs'


//runtime, 本套件執行時之時鐘(測試之注入接縫): timers為可替換之物件屬性, 預設為w-dwdata-source之真時鐘; 取得現在之時刻、請求之逾時與等待、同步之計時皆經此, 各處於使用當下取用
let runtime = {
    timers: realTimers,
}


export default runtime
