const shared = `* { box-sizing: border-box; }
body {
  margin: 0;
  color: #242735;
  font: 18px/1.4 Arial, sans-serif;
  background: #f4f4f2;
}
h1, h2, p { margin: 0; }
button { border: 0; font: inherit; color: inherit; }
main { margin: 42px auto; width: min(920px, 90%); }

`

function site(title, content, css) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<main>${content}</main>
</body>
</html>
`
  return { html, css: shared + css }
}

export const sites = {
  cafe: site('Basil Café', `
  <header>Basil Café</header>
  <section class="menu">
    <h1>Today’s lunch</h1>
    <p>Focaccia, pickles and a cup of lentil soup</p>
    <button class="order">Add to order</button>
  </section>
  <section class="ticket">One lunch · $14</section>
  <footer>Pickup at the kitchen window</footer>
`, `header {
  padding: 10px 18px;
  background: #f2e1b6;
  border-radius: 8px;
}
.menu {
  margin-top: 22px;
  padding: 34px;
  border-radius: 16px;
  background: #e2ede6;
}
h1 { font-size: 36px; }
.order {
  margin-top: 24px;
  padding: 14px 30px;
  background: #235348;
  color: white;
  border-radius: 7px;
}
.ticket {
  margin-top: 18px;
  padding: 20px;
  color: #492718;
  background: #ffffff;
  border-left: 6px solid #b98849;
}
footer {
  padding: 20px;
  background: #e9e7df;
}
`),
  planner: site('Studio schedule', `
  <h1>Studio schedule</h1>
  <div class="grid">
    <aside>Thursday, May 7</aside>
    <section>
      <article id="design">10 AM · Sketch the cover</article>
      <article id="print">2 PM · Check the proofs</article>
      <article id="review">4 PM · Review the binding</article>
    </section>
  </div>
  <button>Book a studio</button>
`, `h1 { padding: 18px; background: #d7e9ec; }
.grid {
  margin-block: 22px;
  display: grid;
  grid-template-columns: 230px 1fr;
  gap: 22px;
}
aside {
  padding: 20px;
  background: #263547;
  color: white;
}
article {
  padding: 20px;
  border-radius: 9px;
  background: #ffffff;
}
article + article { margin-top: 18px; }
#design { background: #b4e0d6; }
#print { background: #f0d7b5; }
#review { background: #d0d4f2; }
button {
  padding: 14px 24px;
  background: #145c7c;
  color: white;
  border-radius: 12px;
}
`),
  library: site('Field guide', `
  <header>Field guide</header>
  <section>
    <article><h2>Swallows</h2><span class="tag" id="coast">Coast</span></article>
    <article><h2>Jays</h2><span class="tag" id="woods">Forest</span></article>
    <article><h2>Larks</h2><span class="tag" id="grass">Meadow</span></article>
  </section>
  <footer>Three species in your collection</footer>
`, `:root {
  --ink: #394a68;
  --paper: #ffffff;
}
header {
  padding: 15px 24px;
  background: #c4ceb0;
  font-size: 26px;
}
section { display: flex; gap: 16px; margin-block: 24px; }
article {
  flex: 1;
  padding: 24px;
  background: var(--paper);
  border-radius: 8px;
}
.tag {
  display: inline-block;
  padding: 10px 18px;
  margin-top: 54px;
  color: white;
  background: var(--ink);
  border-radius: 5px;
}
#woods { outline: 2px solid transparent; }
#grass { box-shadow: none; }
footer { padding: 18px 20px; background: #efe1cc; }
`),
  radio: site('Radio room', `
  <header>Room 04</header>
  <section class="player">
    <h1>Night radio</h1>
    <p>Live from the hills</p>
    <div class="track"><div class="elapsed"></div></div>
    <button class="listen">Listen now</button>
    <button class="later">Save for later</button>
  </section>
  <footer>Next up · Saturday selections</footer>
`, `header {
  padding: 12px 20px;
  background: #ede0b6;
  border-radius: 10px;
}
.player {
  padding: 32px;
  margin-block: 16px;
  background: #21212d;
  color: #ffffff;
  border-radius: 14px;
}
.track {
  margin-block: 24px;
  height: 22px;
  background: #545566;
}
.elapsed {
  height: 100%;
  width: 28%;
  background: #f1ab8e;
}
button { padding: 12px 18px; border-radius: 7px; }
.listen { background: #8fe3c0; color: #112b22; }
.later { background: #404254; }
footer { padding: 22px; background: #dddcdf; }
`),
}
