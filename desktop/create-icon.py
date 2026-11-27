from PIL import Image, ImageDraw
from pathlib import Path

root = Path(__file__).parent
image = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((24, 24, 1000, 1000), radius=220, fill='#174C43')
draw.rounded_rectangle((235, 165, 795, 855), radius=70, fill='#EAE5D6')
draw.rounded_rectangle((185, 205, 745, 895), radius=65, fill='#FAF7EE')
draw.rounded_rectangle((185, 205, 255, 895), radius=30, fill='#D6B87B')
draw.rounded_rectangle((335, 335, 635, 410), radius=16, fill='#174C43')
draw.rounded_rectangle((335, 335, 410, 755), radius=16, fill='#174C43')
draw.rounded_rectangle((335, 505, 585, 580), radius=16, fill='#174C43')
draw.ellipse((565, 685, 655, 775), fill='#D6B87B')
image.save(root / 'icon.png')
image.save(root / 'icon.ico', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
