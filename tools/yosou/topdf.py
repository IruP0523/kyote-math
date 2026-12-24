import glob, os
from playwright.sync_api import sync_playwright
os.chdir(os.path.dirname(os.path.abspath(__file__)))
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page()
    for f in sorted(glob.glob('out/*.html')):
        pg.goto('file://' + os.path.abspath(f)); pg.wait_for_timeout(300)
        over = pg.evaluate("[...document.querySelectorAll('.pg')].map((p,i)=>{const c=p.querySelector('.ct');return c&&c.scrollHeight>c.clientHeight+1?i+':'+(c.scrollHeight-c.clientHeight):null}).filter(Boolean)")
        pg.pdf(path=f[:-5] + '.pdf', width='210mm', height='297mm', print_background=True)
        print(f, 'pages', pg.evaluate("document.querySelectorAll('.pg').length"), 'OVERFLOW' if over else '', over)
    b.close()
