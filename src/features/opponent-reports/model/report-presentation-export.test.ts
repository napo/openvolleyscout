import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { posix } from 'node:path';
import { buildReportOdp, buildReportPptx, pptxPalette } from './report-presentation-export';
import { PRINT_THEMES, clubPrintTheme } from '@src/lib/theme/print-theme';
import { embeddedImage, embeddedImageSize, fitImageBox, markerViewportScale, type PresentationScene } from './report-presentation-scene';
const paint={fill:'EAF3F3',fillOpacity:.4,stroke:'142E42',strokeOpacity:1,strokeWidth:1,dashed:true};
const scene:PresentationScene={width:419.528,height:595.276,pages:[[
 {kind:'rect',x:20,y:40,width:210,height:210,radius:4,paint},
 {kind:'path',points:[{x:20,y:40},{x:230,y:40}],closed:false,paint},
 {kind:'ellipse',x:50,y:80,width:23,height:23,paint},
 {kind:'path',points:[{x:90,y:40},{x:25,y:200},{x:150,y:200}],closed:true,paint},
 {kind:'text',x:25,y:35,width:170,height:15,fontSize:10,bold:true,italic:true,color:'142E42',text:'Coach <#8> & direction 42%',rtl:false},
 {kind:'text',x:25,y:60,width:170,height:15,fontSize:10,bold:false,color:'142E42',text:'نص عربي 日本語',rtl:true},
],[]]};
describe('editable report presentation exports',()=>{
 it('keeps the OVS colour scheme of the deck unless another print theme is chosen',()=>{
  const theme1=(t?:Parameters<typeof buildReportPptx>[2])=>strFromU8(unzipSync(buildReportPptx(scene,'T',t))['ppt/theme/theme1.xml']);
  const pinned=theme1();
  expect(theme1(PRINT_THEMES.ovs)).toBe(pinned);
  expect(pinned).toContain('<a:accent1><a:srgbClr val="007E80"/></a:accent1>');
  expect(pinned).toContain('<a:dk2><a:srgbClr val="203847"/></a:dk2>');
  const club=clubPrintTheme({primary:'#123456',accent:'#aa0000'});
  const themed=theme1(club);
  expect(themed).toContain('<a:dk2><a:srgbClr val="123456"/></a:dk2>');
  expect(themed).toContain(`<a:accent1><a:srgbClr val="${club.accent.slice(1).toUpperCase()}"/></a:accent1>`);
  // Colours with a meaning (red, blue, amber) never follow the theme.
  for(const id of ['black-white','high-contrast','ovs-blue'] as const){
   const palette=pptxPalette(PRINT_THEMES[id]);
   expect([palette.accent2,palette.accent3,palette.accent5]).toEqual(['DC2626','2563EB','B97813']);
  }
  expect(pptxPalette(PRINT_THEMES['black-white']).dk1).toBe('000000');
 });
 it('supports Firefox markers with a null viewBox without aborting presentation export',()=>{
  expect(markerViewportScale(null,4,4)).toBe(1);
  expect(markerViewportScale(undefined,4,4)).toBe(1);
  expect(markerViewportScale({width:0,height:0},4,4)).toBe(1);
  expect(markerViewportScale({width:10,height:10},6,5)).toBe(.5);
 });
 it('writes native PPTX shapes/text and resolves every internal relationship',()=>{
  const entries=unzipSync(buildReportPptx(scene,'Report & title'));
  const slide=strFromU8(entries['ppt/slides/slide1.xml']);
  expect(slide).toContain('Coach &lt;#8&gt; &amp; direction 42%');
  expect(slide).toContain('نص عربي 日本語');expect(slide).toContain('rtl="1"');
  expect(slide).toContain('<a:custGeom>');expect(slide).toContain('prst="ellipse"');
  expect(slide).toContain('typeface="Ubuntu"');
  expect(slide).toContain('b="1" i="1"');
  expect(slide).not.toContain('<p:pic>');expect(slide).not.toContain('<a:blip');
  expect(Object.keys(entries).some(p=>p.startsWith('ppt/media/'))).toBe(false);
  expect(strFromU8(entries['ppt/presentation.xml'])).toContain('cx="5328006"');
  for(const [path,bytes] of Object.entries(entries).filter(([path])=>path.endsWith('.rels'))){
   const base=path==='_rels/.rels'?'':posix.dirname(posix.dirname(path));
   for(const match of strFromU8(bytes).matchAll(/Target="([^"]+)"/g))expect(entries[posix.normalize(posix.join(base,match[1]))],`${path} -> ${match[1]}`).toBeDefined();
  }
 });
 it('preserves the full A4 plan dimensions, page count and content in PPTX',()=>{
  const a4={...scene,width:595.276,height:841.89};
  const entries=unzipSync(buildReportPptx(a4,'Full report'));
  const presentation=strFromU8(entries['ppt/presentation.xml']);
  expect(presentation).toContain('cx="7560005" cy="10692003"');
  expect(presentation.match(/<p:sldId /g)).toHaveLength(a4.pages.length);
  expect(strFromU8(entries['ppt/slides/slide1.xml'])).toContain('direction 42%');
 });
 it('writes OpenDocument with the uncompressed mimetype first, native editable objects and page size',()=>{
  const bytes=buildReportOdp(scene,'Open report');
  expect(new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint16(8,true)).toBe(0);
  const entries=unzipSync(bytes), content=strFromU8(entries['content.xml']);
  expect(Object.keys(entries)[0]).toBe('mimetype');
  expect(strFromU8(entries.mimetype)).toBe('application/vnd.oasis.opendocument.presentation');
  expect(content.match(/<draw:page /g)).toHaveLength(2);
  expect(content).toContain('fo:font-family="Ubuntu"');
  expect(content).toContain('fo:font-style="italic"');
  expect(content).toContain('<draw:line');expect(content).toContain('fo:padding-left="0cm"');expect(content).toContain('fo:wrap-option="no-wrap"');expect(content).toContain('<draw:polygon');expect(content).toContain('<draw:ellipse');
  expect(content).toContain('<text:p text:style-name=');expect(content).toContain('Coach');
  expect(content).toContain('نص');expect(content).toContain('日本語');
  expect(content).not.toContain('<draw:image');
  expect(strFromU8(entries['styles.xml'])).toContain('fo:page-width="14.80002cm"');
 });

 it('reads the size of a PNG or JPEG from its header and fits it like SVG preserveAspectRatio',()=>{
  const png=new Uint8Array(24);png.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52]);
  new DataView(png.buffer).setUint32(16,200);new DataView(png.buffer).setUint32(20,100);
  expect(embeddedImageSize(png)).toEqual({width:200,height:100});
  const jpeg=Uint8Array.from([0xff,0xd8,0xff,0xe0,0,4,0,0,0xff,0xc0,0,17,8,0,50,0,150,3,0,0,0,0,0,0]);
  expect(embeddedImageSize(jpeg)).toEqual({width:150,height:50});
  expect(embeddedImageSize(Uint8Array.from([1,2,3,4]))).toBeNull();
  expect(fitImageBox({x:10,y:10,width:52,height:52},{width:200,height:100},'xMaxYMid meet')).toEqual({x:10,y:23,width:52,height:26});
  expect(fitImageBox({x:0,y:0,width:40,height:40},{width:100,height:200},'xMaxYMid meet')).toEqual({x:20,y:0,width:20,height:40});
  expect(fitImageBox({x:0,y:0,width:40,height:40},{width:100,height:200},'none')).toEqual({x:0,y:0,width:40,height:40});
  expect(embeddedImage('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
 });
 it('embeds the club logo once in PPTX and ODP, with every reference resolved',()=>{
  const logo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const withLogo:PresentationScene={...scene,pages:[[...scene.pages[0],{kind:'image',href:logo,x:350,y:7,width:52,height:52}],[{kind:'image',href:logo,x:350,y:7,width:52,height:52}]]};
  const pptx=unzipSync(buildReportPptx(withLogo,'Logo'));
  expect(Object.keys(pptx).filter(p=>p.startsWith('ppt/media/'))).toEqual(['ppt/media/image1.png']);
  expect(strFromU8(pptx['[Content_Types].xml'])).toContain('<Default Extension="png" ContentType="image/png"/>');
  for(const i of [1,2]){
   const slide=strFromU8(pptx[`ppt/slides/slide${i}.xml`]);
   expect(slide).toContain('<p:pic>');expect(slide).toContain('r:embed="rIdPicture1"');
   expect(strFromU8(pptx[`ppt/slides/_rels/slide${i}.xml.rels`])).toContain('Target="../media/image1.png"');
  }
  for(const [path,bytes] of Object.entries(pptx).filter(([path])=>path.endsWith('.rels'))){
   const base=path==='_rels/.rels'?'':posix.dirname(posix.dirname(path));
   for(const match of strFromU8(bytes).matchAll(/Target="([^"]+)"/g))expect(pptx[posix.normalize(posix.join(base,match[1]))],`${path} -> ${match[1]}`).toBeDefined();
  }
  const odp=unzipSync(buildReportOdp(withLogo,'Logo'));
  expect(odp['Pictures/image1.png']).toBeDefined();
  const content=strFromU8(odp['content.xml']);
  expect(content.match(/<draw:image xlink:href="Pictures\/image1.png"/g)).toHaveLength(2);
  expect(content).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
  expect(strFromU8(odp['META-INF/manifest.xml'])).toContain('manifest:full-path="Pictures/image1.png" manifest:media-type="image/png"');
 });
});
