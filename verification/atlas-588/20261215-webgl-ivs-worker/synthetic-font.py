from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
import sys
fb=FontBuilder(1000,isTTF=True)
fb.setupGlyphOrder(['.notdef','straight','hook','ivsStraight'])
def glyph(points):
    pen=TTGlyphPen(None)
    if points:
        pen.moveTo(points[0])
        for point in points[1:]: pen.lineTo(point)
        pen.closePath()
    return pen.glyph()
fb.setupCharacterMap({0x31350:'straight',0xf000:'straight',0xf001:'hook'})
uvs=CmapSubtable.newSubtable(14); uvs.platformID=0; uvs.platEncID=5; uvs.language=0xff; uvs.cmap={}; uvs.uvsDict={0xe0100:[(0x31350,'ivsStraight')]}; fb.font['cmap'].tables.append(uvs)
fb.setupGlyf({'.notdef':glyph([]),'straight':glyph([(50,100),(350,100),(350,740),(50,740)]),'ivsStraight':glyph([(50,100),(350,100),(350,740),(50,740)]),'hook':glyph([(50,100),(750,100),(750,350),(300,350),(300,740),(50,740)])})
fb.setupHorizontalMetrics({'.notdef':(600,0),'straight':(600,50),'ivsStraight':(600,50),'hook':(900,50)})
fb.setupHorizontalHeader(ascent=850,descent=-150)
fb.setupNameTable({'familyName':'Atlas IVS Control','styleName':'Regular','uniqueFontIdentifier':'Atlas IVS Control Regular','fullName':'Atlas IVS Control Regular','psName':'AtlasIVSControl'})
fb.setupOS2(sTypoAscender=850,sTypoDescender=-150,usWinAscent=850,usWinDescent=150)
fb.setupPost()
addOpenTypeFeaturesFromString(fb.font, 'languagesystem DFLT dflt; languagesystem hani ZHS; languagesystem hani ZHT; feature locl { script hani; language ZHS; sub straight by hook; } locl;')
fb.font.recalcTimestamp=False
fb.font['head'].created=fb.font['head'].modified=3800000000
fb.save(sys.argv[1])
