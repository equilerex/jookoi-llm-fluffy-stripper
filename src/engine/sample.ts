/**
 * The demo paste: a web page where the useful part is a small share of the markup.
 * It opens as Markdown, because that shows most of what the tool does.
 */
export const SAMPLE_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Fluffy pancakes | Sunday Kitchen</title>
  <link rel="stylesheet" href="/assets/main.4f9c1a.css">
  <style>.recipe{max-width:720px;margin:0 auto}.btn{border-radius:8px;padding:12px 20px}</style>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','G-EXAMPLE');</script>
</head>
<body class="theme-light has-sticky-header js-ready">
  <div class="cookie-banner" hidden><p>We value your privacy.</p><button class="btn btn--primary">Accept all</button></div>
  <header class="site-header site-header--sticky">
    <a class="logo" href="/"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><path d="M4 16c0-6.6 5.4-12 12-12s12 5.4 12 12-5.4 12-12 12S4 22.6 4 16z"/></svg></a>
    <nav class="nav" aria-label="Main">
      <ul class="nav__list">
        <li class="nav__item"><a class="nav__link" href="/breakfast">Breakfast</a></li>
        <li class="nav__item"><a class="nav__link" href="/lunch">Lunch</a></li>
        <li class="nav__item"><a class="nav__link" href="/dinner">Dinner</a></li>
        <li class="nav__item"><a class="nav__link" href="/baking">Baking</a></li>
        <li class="nav__item"><a class="nav__link" href="/drinks">Drinks</a></li>
      </ul>
    </nav>
  </header>
  <main class="layout layout--two-column">
    <article class="recipe" data-post-id="48213" itemscope itemtype="https://schema.org/Recipe">
      <h1 class="recipe__title u-mt-4 u-mb-2">Fluffy pancakes</h1>
      <p class="recipe__lead text-lg text-gray-700">Thick, soft pancakes in <strong>20 minutes</strong>. The trick is to <em>stop mixing early</em>.</p>
      <div class="ad-slot ad-slot--inline" data-ad-unit="recipe_mid" style="min-height:250px"></div>
      <h2 class="recipe__heading">Ingredients</h2>
      <table class="table table--striped">
        <thead><tr><th class="table__cell">Ingredient</th><th class="table__cell">Amount</th></tr></thead>
        <tbody>
          <tr class="table__row"><td class="table__cell">Flour</td><td class="table__cell">200 g</td></tr>
          <tr class="table__row"><td class="table__cell">Milk</td><td class="table__cell">250 ml</td></tr>
          <tr class="table__row"><td class="table__cell">Baking powder</td><td class="table__cell">2 tsp</td></tr>
        </tbody>
      </table>
      <h2 class="recipe__heading">Method</h2>
      <ol class="steps">
        <li class="steps__item"><span class="steps__text">Whisk the dry ingredients, then pour in the milk.</span></li>
        <li class="steps__item"><span class="steps__text">Stir until just combined. Lumps are fine.</span></li>
        <li class="steps__item"><span class="steps__text">Fry on medium heat until bubbles form, then flip once.</span></li>
      </ol>
      <blockquote class="tip"><p>Let the batter rest for five minutes. It makes them taller.</p></blockquote>
      <p class="recipe__more">Too many? <a class="link link--underline" href="/freezing-pancakes?utm_source=recipe&amp;utm_medium=inline">Freeze them</a> for a month.</p>
    </article>
  </main>
  <footer class="site-footer"><p class="site-footer__text">Questions? Write to hello@sunday-kitchen.example</p></footer>
  <script src="/assets/vendor.91bd02.js" defer></script>
  <script>!function(e,t){e.__kitchen=t;var n=document.createElement("script");n.async=1;n.src="/t.js?v=3";document.head.appendChild(n)}(window,{ab:"B",page:"recipe"});</script>
</body>
</html>
`;
