"""Inline the Studio sources into one self-contained page: powerplant/web/studio.html (run from anywhere)."""
import pathlib
here = pathlib.Path(__file__).resolve().parent
parts = ["core.js", "symbols.js", "i18n.js", "templates.js", "app.js"]
js = "\n".join((here / p).read_text(encoding="utf-8") for p in parts if (here / p).exists())
html = (here / "index.src.html").read_text(encoding="utf-8")
out = html.replace("/*@CSS*/", (here / "style.css").read_text(encoding="utf-8")).replace("/*@JS*/", js.replace("</script>", "<\\/script>"))
dst = here.parent / "studio.html"
dst.write_text(out, encoding="utf-8")
print(f"wrote {dst} ({len(out)//1024} KB)")
