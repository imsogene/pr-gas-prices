"""Write data/gas_data.js (a script copy of gas_data.json) so the desktop app can read the
data from disk, where browsers block fetch(). Usage: python make_data_js.py gas_data.json out.js"""
import json, sys
src, out = sys.argv[1], sys.argv[2]
data = json.load(open(src, encoding="utf-8"))
payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
open(out, "w", encoding="utf-8").write("window.GASPR_BUNDLED_DATA = " + payload + ";\n")
