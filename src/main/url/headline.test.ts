import { describe, expect, it } from 'vitest'
import { decodeEntities, findHeadline, htmlToText, stripHiddenContent } from './headline'

function headlineOf(html: string): { text: string; from: string } | null {
  return findHeadline(html)
}

describe('findHeadline: which candidate wins', () => {
  it('og:title wins over h1 and title', () => {
    const html = [
      '<html><head><title>Title text</title>',
      '<meta property="og:title" content="Open Graph headline">',
      '</head><body><h1>Page h1</h1></body></html>'
    ].join('')
    expect(headlineOf(html)).toEqual({ text: 'Open Graph headline', from: 'og-title' })
  })

  it('an h1 inside article wins over an earlier header h1; main is used when there is no article', () => {
    const withArticle =
      '<body><header><h1>Site logo</h1></header><main><h1>Main h1</h1><article><h1>Story h1</h1></article></main></body>'
    expect(headlineOf(withArticle)).toEqual({ text: 'Story h1', from: 'article-h1' })

    const withMain = '<body><header><h1>Site logo</h1></header><main><h1>Main h1</h1></main></body>'
    expect(headlineOf(withMain)).toEqual({ text: 'Main h1', from: 'article-h1' })

    const articleWithoutH1 = '<body><h1>Early</h1><article><h2>Sub</h2></article><main><h1>Main h1</h1></main></body>'
    expect(headlineOf(articleWithoutH1)).toEqual({ text: 'Main h1', from: 'article-h1' })
  })

  it('twitter:title is used when there is no og:title and no article or main h1', () => {
    const html =
      '<head><meta name="twitter:title" content="Tweet headline"><title>Title text</title></head><body><h1>Page h1</h1></body>'
    expect(headlineOf(html)).toEqual({ text: 'Tweet headline', from: 'twitter-title' })

    const articleWins =
      '<head><meta name="twitter:title" content="Tweet headline"></head><body><article><h1>Story</h1></article></body>'
    expect(headlineOf(articleWins)).toEqual({ text: 'Story', from: 'article-h1' })
  })

  it('the first h1 is used next, then the title', () => {
    expect(headlineOf('<head><title>Title text</title></head><body><h1>First</h1><h1>Second</h1></body>')).toEqual({
      text: 'First',
      from: 'first-h1'
    })
    expect(headlineOf('<h1 class="big" id=top>Classy</h1>')).toEqual({ text: 'Classy', from: 'first-h1' })
    expect(headlineOf('<head><title>Only the title</title></head><body><p>No heading</p></body>')).toEqual({
      text: 'Only the title',
      from: 'title'
    })
  })

  it('reads tags and attributes in any letter case, with any quoting, from property or name', () => {
    expect(headlineOf("<META PROPERTY='OG:Title' CONTENT='Shouting'>")).toEqual({ text: 'Shouting', from: 'og-title' })
    expect(headlineOf('<meta name="og:title" content=Plain>')).toEqual({ text: 'Plain', from: 'og-title' })
    expect(headlineOf('<meta property="twitter:title" content="Prop">')).toEqual({ text: 'Prop', from: 'twitter-title' })
    expect(headlineOf('<meta content="Reversed order" property="og:title"/>')).toEqual({
      text: 'Reversed order',
      from: 'og-title'
    })
    expect(headlineOf('<H1>Upper</H1>')).toEqual({ text: 'Upper', from: 'first-h1' })
    expect(headlineOf('<h10>Not an h1</h10><h1>Real</h1>')).toEqual({ text: 'Real', from: 'first-h1' })
    expect(headlineOf('<metadata content="x" property="og:title"><h1>Real</h1>')).toEqual({
      text: 'Real',
      from: 'first-h1'
    })
  })

  it('takes the first meta tag of a kind that has content, and skips an empty one', () => {
    const html = '<meta property="og:title" content="   "><meta property="og:title" content="Second"><meta property="og:title" content="Third">'
    expect(headlineOf(html)).toEqual({ text: 'Second', from: 'og-title' })
  })

  it('the title is text: entities are decoded and tags are not stripped', () => {
    expect(headlineOf('<title>Fish &amp; <b>chips</b></title>')).toEqual({ text: 'Fish & <b>chips</b>', from: 'title' })
  })
})

describe('findHeadline: the site name', () => {
  const SITE = '<meta property="og:site_name" content="Example News">'

  it('a site name suffix or prefix from og:site_name is cut, for each separator', () => {
    for (const separator of [' | ', ' - ', ' – ', ' — ', ' · ', ' :: ']) {
      expect(headlineOf(`${SITE}<title>Storm hits coast${separator}Example News</title>`), `suffix ${separator}`).toEqual({
        text: 'Storm hits coast',
        from: 'title'
      })
      expect(headlineOf(`${SITE}<title>Example News${separator}Storm hits coast</title>`), `prefix ${separator}`).toEqual({
        text: 'Storm hits coast',
        from: 'title'
      })
    }
  })

  it('cuts the site name whatever its letter case, and from an og:title too', () => {
    expect(headlineOf(`${SITE}<meta property="og:title" content="Storm hits coast | EXAMPLE NEWS">`)).toEqual({
      text: 'Storm hits coast',
      from: 'og-title'
    })
  })

  it('cuts nothing without a separator, without og:site_name, or when only the site name would be left', () => {
    expect(headlineOf(`${SITE}<title>Storm hits Example News</title>`)?.text).toBe('Storm hits Example News')
    expect(headlineOf(`${SITE}<title>Storm hits coast|Example News</title>`)?.text).toBe('Storm hits coast|Example News')
    expect(headlineOf('<title>Storm hits coast | Example News</title>')?.text).toBe('Storm hits coast | Example News')
    expect(headlineOf(`${SITE}<title>Example News | Example News</title>`)?.text).toBe('Example News | Example News')
    expect(headlineOf(`${SITE}<title>Example News | ***</title>`)?.text).toBe('Example News | ***')
  })

  it('an h1 equal to the site name is skipped', () => {
    const html = `${SITE}<head><title>Storm hits coast | Example News</title></head><body><h1>EXAMPLE NEWS</h1></body>`
    expect(headlineOf(html)).toEqual({ text: 'Storm hits coast', from: 'title' })

    const inHeader = `${SITE}<header><h1><a href="/">Example News</a></h1></header><article><h1>Real story</h1></article>`
    expect(headlineOf(inHeader)).toEqual({ text: 'Real story', from: 'article-h1' })

    expect(headlineOf(`${SITE}<meta property="og:title" content="example news"><h1>Real story</h1>`)).toEqual({
      text: 'Real story',
      from: 'first-h1'
    })
  })
})

describe('findHeadline: cleaning', () => {
  it('entities are decoded: &amp; &#8217; &#x2019; &rsquo; &nbsp;, an unknown named entity stays, &#0; and &#xD800; become U+FFFD', () => {
    const html = '<h1>Tom &amp; Jerry&#8217;s &#x2019;a&rsquo;&nbsp;b &unknownthing; &#0; &#xD800; &#x110000;</h1>'
    expect(headlineOf(html)?.text).toBe('Tom & Jerry’s ’a’ b &unknownthing; � � �')
    expect(headlineOf('<meta property="og:title" content="A &amp; B &quot;c&quot; &#39;d&#39;">')?.text).toBe(
      'A & B "c" \'d\''
    )
  })

  it('tags inside an h1 are removed: `Big <em>news</em><br>today` gives `Big news today`', () => {
    expect(headlineOf('<h1>Big <em>news</em><br>today</h1>')).toEqual({ text: 'Big news today', from: 'first-h1' })
    expect(headlineOf('<h1>Bi<b>g</b> <a href="/x" title="a b">ne</a>ws</h1>')?.text).toBe('Big news')
    expect(headlineOf('<h1>Pay <span class="x">5 &lt; 6</span></h1>')?.text).toBe('Pay 5 < 6')
  })

  it('control and bidi characters are removed and whitespace collapses', () => {
    expect(headlineOf('<h1>‮Big\u0000\u0007 ‏news⁦⁩\u0085\u007F</h1>')?.text).toBe('Big news')
    expect(headlineOf('<h1>  Big\n\t\r\n  news    today  </h1>')?.text).toBe('Big news today')
    expect(headlineOf('<h1>Big\nnews</h1>')?.text).toBe('Big news')
    expect(headlineOf('<h1>Big&#x202E;news&#8206;&#8207;x&#x200E;</h1>')?.text).toBe('Bignewsx')
    expect(headlineOf('<meta property="og:title" content="  A\n\n B  ">')?.text).toBe('A B')
  })

  it('a candidate of only punctuation is skipped', () => {
    expect(headlineOf('<meta property="og:title" content="***"><h1>Real</h1>')).toEqual({ text: 'Real', from: 'first-h1' })
    expect(headlineOf('<h1> — … — </h1><title>Real title</title>')).toEqual({ text: 'Real title', from: 'title' })
    expect(headlineOf('<h1>***</h1><title>---</title>')).toBeNull()
    expect(headlineOf('<h1>№ 7</h1>')?.text).toBe('№ 7')
    expect(headlineOf('<h1>日本語</h1>')?.text).toBe('日本語')
  })

  it('no candidate gives null', () => {
    expect(headlineOf('')).toBeNull()
    expect(headlineOf('<html><body><p>Just a paragraph</p></body></html>')).toBeNull()
    expect(headlineOf('<h1></h1><title> </title>')).toBeNull()
    expect(headlineOf('plain text with no markup at all')).toBeNull()
  })
})

describe('findHeadline: hidden content', () => {
  it('a script holding `<h1>Not this</h1>` and `document.title` is never used', () => {
    const html = [
      '<script>document.title = "Script title"; var s = "<h1>Not this</h1>"; var t = "<title>Nor this</title>"</script>',
      '<style>h1::before { content: "<h1>CSS</h1>" }</style>',
      '<h1>Visible</h1>'
    ].join('')
    expect(headlineOf(html)).toEqual({ text: 'Visible', from: 'first-h1' })
    expect(headlineOf('<script>var h = "<h1>Not this</h1>"</script>')).toBeNull()
    expect(headlineOf('<SCRIPT type="x">\n<h1>Not this</h1>\n</SCRIPT >')).toBeNull()
  })

  it('a title inside svg, an h1 inside a comment, noscript or template, and an unterminated script are ignored', () => {
    expect(headlineOf('<svg><title>Icon</title></svg><h1>Real</h1>')).toEqual({ text: 'Real', from: 'first-h1' })
    expect(headlineOf('<svg><title>Icon</title></svg>')).toBeNull()
    expect(headlineOf('<!-- <h1>Old</h1> --><h1>Real</h1>')).toEqual({ text: 'Real', from: 'first-h1' })
    expect(headlineOf('<noscript><h1>Enable JS</h1></noscript><h1>Real</h1>')?.text).toBe('Real')
    expect(headlineOf('<template><h1>Later</h1></template><h1>Real</h1>')?.text).toBe('Real')
    expect(headlineOf('<h1>Real</h1><script>var x = "<h1>Not this</h1>')?.text).toBe('Real')
    expect(headlineOf('<script src="a.js"><h1>Not this</h1>')).toBeNull()
    expect(headlineOf('<h1>Real</h1><!-- <h1>Not this</h1>')?.text).toBe('Real')
    expect(headlineOf('<meta property="og:title" content="Meta"><template><meta property="og:title" content="Hidden"></template>')?.text).toBe('Meta')
  })

  it('an og:title inside a hidden element is never used', () => {
    expect(headlineOf('<noscript><meta property="og:title" content="Hidden"></noscript><h1>Real</h1>')?.from).toBe('first-h1')
  })
})

describe('findHeadline: quoted attribute values and raw text', () => {
  it('a > inside a quoted meta content does not end the tag', () => {
    expect(headlineOf('<meta property="og:title" content="Stocks > Bonds"><h1>Other</h1>')).toEqual({
      text: 'Stocks > Bonds',
      from: 'og-title'
    })
    expect(headlineOf("<meta name='twitter:title' content='A > B'>")).toEqual({ text: 'A > B', from: 'twitter-title' })
    expect(headlineOf('<meta content = "x > y" property = "og:title">')).toEqual({ text: 'x > y', from: 'og-title' })
  })

  it('a > inside a quoted attribute of an h1, an article or an inline tag stays out of the text', () => {
    expect(headlineOf('<h1 title="a>b">Head</h1>')).toEqual({ text: 'Head', from: 'first-h1' })
    expect(headlineOf("<article data-x='>'><h1 class=\"a>b\">Story</h1></article>")).toEqual({
      text: 'Story',
      from: 'article-h1'
    })
    expect(headlineOf('<h1>Big <a href="/x?a>b">news</a> today</h1>')?.text).toBe('Big news today')
  })

  it('a quote that does not follow = is plain text, and a quoted value that never closes owns the rest', () => {
    expect(headlineOf('<h1 a"b>Head</h1>')?.text).toBe('Head')
    expect(headlineOf("<h1 a=b'c>Head</h1>")?.text).toBe('Head')
    expect(headlineOf('<h1 a="b>Head</h1>')).toBeNull()
  })

  it('a title is raw text: a tag or comment in it starts nothing, and what follows is kept', () => {
    expect(headlineOf('<title>Using <script> tags</title><h1>Good</h1>')).toEqual({ text: 'Good', from: 'first-h1' })
    expect(headlineOf('<title>Using <script> tags</title><p>x</p>')).toEqual({
      text: 'Using <script> tags',
      from: 'title'
    })
    expect(headlineOf('<TITLE>Why <!-- not</TITLE>')).toEqual({ text: 'Why <!-- not', from: 'title' })
    expect(headlineOf('<title>Why <!-- not</title><h1>Good</h1>')?.text).toBe('Good')
    expect(headlineOf('<title>Open <style>')).toEqual({ text: 'Open <style>', from: 'title' })
  })

  it('a comment opener inside a quoted attribute value is not a comment', () => {
    expect(headlineOf('<meta property="og:title" content="a<!--b"><h1>Real</h1>')).toEqual({
      text: 'a<!--b',
      from: 'og-title'
    })
  })

  it('a --!> ends a comment, so the headline after it is read', () => {
    expect(headlineOf('<!-- old --!><h1>Real</h1>')).toEqual({ text: 'Real', from: 'first-h1' })
  })

  it('an svg whose attribute holds /> is not self-closed, so its title is not the headline', () => {
    expect(headlineOf('<svg data-x="/>"><title>Icon</title></svg>')).toBeNull()
    expect(headlineOf('<svg data-x="/>"><title>Icon</title></svg><h1>Real</h1>')).toEqual({
      text: 'Real',
      from: 'first-h1'
    })
  })
})

describe('stripHiddenContent', () => {
  it('removes comments and the whole element, contents included, for each hidden element', () => {
    for (const name of ['script', 'style', 'noscript', 'template', 'textarea', 'iframe', 'noembed', 'noframes', 'xmp', 'svg', 'math', 'object']) {
      expect(stripHiddenContent(`a<${name} x="1">hidden <b>text</b></${name}>b`), name).toBe('ab')
      expect(stripHiddenContent(`a<${name.toUpperCase()}>hidden</${name.toUpperCase()}>b`), `${name} upper`).toBe('ab')
    }
    expect(stripHiddenContent('a<!-- x > y <b>z</b> -->b')).toBe('ab')
    expect(stripHiddenContent('a<!---->b<!-->c<!--->d')).toBe('abcd')
  })

  it('keeps everything else, including look-alike names and stray end tags', () => {
    const kept = '<scripty>x</scripty><styles>y</styles></script><p>z</p> a < b'
    expect(stripHiddenContent(kept)).toBe(kept)
    expect(stripHiddenContent('')).toBe('')
    expect(stripHiddenContent('no markup')).toBe('no markup')
  })

  it('an unterminated comment or element removes everything to the end', () => {
    expect(stripHiddenContent('a<!-- never closed <h1>x</h1>')).toBe('a')
    expect(stripHiddenContent('a<script>never closed <h1>x</h1>')).toBe('a')
    expect(stripHiddenContent('a<script never closed')).toBe('a')
    expect(stripHiddenContent('a<script>x</script')).toBe('a')
    expect(stripHiddenContent('a<script>x</scripts>y</script>b')).toBe('ab')
  })

  it('removes nested svg, template and object elements as one element', () => {
    expect(stripHiddenContent('a<svg><svg></svg><title>T</title></svg>b')).toBe('ab')
    expect(stripHiddenContent('a<template><template>x</template>y</template>b')).toBe('ab')
    expect(stripHiddenContent('a<object><object>x</object>y</object>b')).toBe('ab')
    expect(stripHiddenContent('a<script><script></script>b')).toBe('ab')
  })

  it('a self-closed svg or math tag is just the tag', () => {
    expect(stripHiddenContent('a<svg class="i"/>b<math/>c')).toBe('abc')
    expect(stripHiddenContent('a<svg class="i" />b<h1>x</h1>')).toBe('ab<h1>x</h1>')
  })

  it('never reads a quoted attribute value as markup: a comment or hidden element opener in one is kept', () => {
    for (const html of [
      '<meta property="og:title" content="a<!--b"><h1>x</h1>',
      '<p title="<script>">x</p>y',
      "<p title='<style>'>x</p>y",
      '<a href="/?q=<svg>">x</a>',
      '<p title = "<template>">x</p>'
    ]) {
      expect(stripHiddenContent(html), html).toBe(html)
    }
    expect(stripHiddenContent('a<p title="x">b<script>c</script></p>')).toBe('a<p title="x">b</p>')
  })

  it('an svg or math tag whose quoted value holds /> is a whole start tag, not a self-closed one', () => {
    expect(stripHiddenContent('<svg data-x="/>"><title>Icon</title></svg><h1>Real</h1>')).toBe('<h1>Real</h1>')
    expect(stripHiddenContent("<math a='/>'>x</math>y")).toBe('y')
  })

  it('a comment ends at -->, --!>, or a --> after a stray --; a -- > or --!b does not end it', () => {
    expect(stripHiddenContent('a<!-- x -->b')).toBe('ab')
    expect(stripHiddenContent('a<!-- x --!>b')).toBe('ab')
    expect(stripHiddenContent('a<!-- x --->b')).toBe('ab')
    expect(stripHiddenContent('a<!-- x -- > y -->b')).toBe('ab')
    expect(stripHiddenContent('a<!-- x --!b -->c')).toBe('ac')
    expect(stripHiddenContent('a<!-- x --!')).toBe('a')
  })

  it('keeps a title whole, whatever it holds, up to its end tag', () => {
    expect(stripHiddenContent('<title>a <script>b</title>c')).toBe('<title>a <script>b</title>c')
    expect(stripHiddenContent('<title>a <!-- b</title>c<script>d</script>')).toBe('<title>a <!-- b</title>c')
    expect(stripHiddenContent('<title>never closed <script>x')).toBe('<title>never closed <script>x')
  })

  it('finds tags by the original offsets even after a character whose lower case is longer', () => {
    // `İ` (U+0130) lower-cases to two code units, which would shift every index taken from a lower-cased copy.
    expect(stripHiddenContent('İİİ<script>x</script><h1>Real</h1>')).toBe('İİİ<h1>Real</h1>')
    expect(stripHiddenContent('İ<!-- c -->İ<SVG>x</SVG>İ')).toBe('İİİ')
    expect(findHeadline('İİİİ<script>var a = 1</script><h1>Real</h1>')).toEqual({ text: 'Real', from: 'first-h1' })
    expect(findHeadline('İİİİ<title>İstanbul</title>')).toEqual({ text: 'İstanbul', from: 'title' })
  })
})

describe('decodeEntities', () => {
  it('decodes numeric references, in decimal and hex, with any letter case', () => {
    expect(decodeEntities('&#65;&#x41;&#X41;&#0000065;&#8217;&#x1F600;')).toBe('AAAA’\u{1F600}')
  })

  it('turns 0, a surrogate and a code point above U+10FFFF into U+FFFD', () => {
    expect(decodeEntities('&#0;&#x0;&#xD800;&#55357;&#xDFFF;&#x110000;&#1114112;&#99999999999999999999;')).toBe('�'.repeat(8))
    expect(decodeEntities('&#x10FFFF;')).toBe('\u{10FFFF}')
  })

  it('decodes the fixed table of named references and leaves the rest as written', () => {
    const table: Record<string, string> = {
      amp: '&',
      lt: '<',
      gt: '>',
      quot: '"',
      apos: "'",
      nbsp: ' ',
      ndash: '–',
      mdash: '—',
      hellip: '…',
      lsquo: '‘',
      rsquo: '’',
      sbquo: '‚',
      ldquo: '“',
      rdquo: '”',
      bdquo: '„',
      laquo: '«',
      raquo: '»',
      middot: '·',
      bull: '•',
      copy: '©',
      reg: '®',
      trade: '™',
      euro: '€',
      pound: '£'
    }
    for (const [name, char] of Object.entries(table)) expect(decodeEntities(`&${name};`), name).toBe(char)
    expect(decodeEntities('&eacute; &AMP; &amp &nbsp &#; &#x; &; &#12a; &foo-bar;')).toBe('&eacute; &AMP; &amp &nbsp &#; &#x; &; &#12a; &foo-bar;')
  })

  it('decodes in one pass: &amp;lt; gives &lt; and &amp;#65; gives &#65;', () => {
    expect(decodeEntities('&amp;lt;')).toBe('&lt;')
    expect(decodeEntities('&amp;#65;')).toBe('&#65;')
    expect(decodeEntities('plain text')).toBe('plain text')
  })
})

describe('htmlToText', () => {
  it('removes inline tags and turns every other tag into a space', () => {
    expect(htmlToText('a<b>b</b><i>c</i><span>d</span><wbr>e')).toBe('abcde')
    expect(htmlToText('one<br>two<p>three</p>four<div>five</div>')).toBe('one two three four five')
    expect(htmlToText('x<br/>y<br />z<hr>w')).toBe('x y z w')
    expect(htmlToText('<A HREF="/x">Link</A> <STRONG>bold</STRONG>')).toBe('Link bold')
  })

  it('decodes entities after the tags are gone, so an escaped tag stays text', () => {
    expect(htmlToText('&lt;b&gt;bold&lt;/b&gt;')).toBe('<b>bold</b>')
    expect(htmlToText('&lt;script&gt;x&lt;/script&gt; <i>y</i>')).toBe('<script>x</script> y')
  })

  it('keeps a `<` that does not open a tag, and drops what follows an unclosed tag', () => {
    expect(htmlToText('1 < 2 and 3 <4')).toBe('1 < 2 and 3 <4')
    expect(htmlToText('keep <b>this</b> <a href="x')).toBe('keep this')
    expect(htmlToText('a<!doctype html>b<?xml version="1.0"?>c')).toBe('a b c')
  })

  it('removes controls and bidi marks (also from entities), keeps tab, newline, CR and form feed as spaces, trims', () => {
    expect(htmlToText('  \u0001a\tb\nc\rd\fe \u000Bf&#x202E;g&#8236; h⁧ i  ')).toBe('a b c d e fg h i')
    expect(htmlToText('a\u000Bb')).toBe('ab')
    expect(htmlToText('‎x‏')).toBe('x')
    expect(htmlToText('   ')).toBe('')
  })
})

describe('findHeadline: time', () => {
  it('a 4 MiB page of quotes, equals signs, comments and titles is processed in under one second', () => {
    const size = 4 * 1024 * 1024
    const fill = (unit: string): string => unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
    const pages: Record<string, () => string> = {
      'quote after =': () => fill('<h1 a="'),
      'quote after spaced =': () => fill("<h1 a = '"),
      'equals signs': () => fill('= = '),
      'meta, equals only': () => fill('<meta ='),
      'quoted >': () => fill('<h1 a=">'),
      'closed comments': () => fill('<!---->'),
      'comment of dashes': () => `<!--${fill('--')}`,
      'comments with a bang': () => fill('<!-- --! -->'),
      'one meta tag that ends': () => `<meta property="og:title" ${fill('a="b" ')}>`,
      'one meta content that ends': () => `<meta property="og:title" content="${fill('x')}">`,
      'closed titles': () => fill('<title></title>')
    }
    for (const [name, make] of Object.entries(pages)) {
      const html = make()
      const start = performance.now()
      findHeadline(html)
      const elapsed = performance.now() - start
      expect(elapsed, `${name} took ${Math.round(elapsed)} ms`).toBeLessThan(1000)
    }
  }, 30_000)

  it('a 4 MiB page of alternating letter case costs about what the same page in lower case does', () => {
    const size = 4 * 1024 * 1024
    const fill = (unit: string): string => unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
    // The best of three, so one slow turn of the garbage collector does not decide it. Both pages become the same
    // text once lower-cased, so what is left over is the cost of lower-casing; a limit in milliseconds would
    // depend on how busy the machine is.
    const best = (html: string): number =>
      Math.min(
        ...[0, 1, 2].map(() => {
          const start = performance.now()
          findHeadline(html)
          return performance.now() - start
        })
      )
    const pairs: ReadonlyArray<readonly [mixed: string, lower: string]> = [
      ['A<', 'a<'],
      ['aA', 'aa'],
      ['aA<', 'aa<']
    ]
    for (const [mixed, lower] of pairs) {
      const base = best(fill(lower))
      const cost = best(fill(mixed))
      expect(cost, `${mixed} took ${Math.round(cost)} ms, ${lower} took ${Math.round(base)} ms`).toBeLessThan(2 * base + 50)
    }
    const mixedWithWide = best(`İ${fill('aA<')}`)
    const lowerWithWide = best(`İ${fill('aa<')}`)
    expect(mixedWithWide, `wide: ${Math.round(mixedWithWide)} ms against ${Math.round(lowerWithWide)} ms`).toBeLessThan(2 * lowerWithWide + 50)
  }, 30_000)

  it('a 4 MiB page of unclosed `<script` and `<h1` openings is processed in under one second', () => {
    const size = 4 * 1024 * 1024
    const fill = (unit: string): string => unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
    const pages: Record<string, string> = {
      'script, no >': fill('<script '),
      'script, closed tag': fill('<script>'),
      'script close tags': fill('</script>'),
      'h1, no >': fill('<h1 '),
      'h1, closed tag': fill('<h1>'),
      'h1 run together': fill('<h1'),
      'script then h1, no >': fill('<script <h1 '),
      'h1 then script, no >': fill('<h1 <script '),
      'both, closed tags': fill('<script><h1>'),
      'comment': fill('<!--'),
      'svg': fill('<svg>'),
      'template': fill('<template><template>'),
      'meta, no >': fill('<meta '),
      'meta, closed tag': fill('<meta>'),
      'meta with content': fill('<meta property="og:title" content="x">'),
      'article, closed tag': fill('<article>'),
      'title, closed tag': fill('<title>'),
      'less-than signs': fill('<'),
      'entity starts': fill('&#'),
      'long digit run': `&#${'1'.repeat(size)}`,
      'quotes': fill('<meta a=" b=\' ')
    }
    for (const [name, html] of Object.entries(pages)) {
      const start = performance.now()
      findHeadline(html)
      const elapsed = performance.now() - start
      expect(elapsed, `${name} took ${Math.round(elapsed)} ms`).toBeLessThan(1000)
    }
  }, 30_000)
})
