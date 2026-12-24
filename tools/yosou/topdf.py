import glob, os
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page()
    for f in sorted(glob.glob('out/*.html')):
        pg.goto('file://' + os.path.abspath(f)); pg.wait_for_timeout(300)
        pg.pdf(path=f[:-5] + '.pdf', format='A4', prefer_css_page_size=True, print_background=True,
               display_header_footer=True, header_template='<span></span>',
               footer_template='<div style="font-size:8px;width:100%;text-align:center;color:#555"><span class="pageNumber"></span></div>')
        print(f)
    b.close()
