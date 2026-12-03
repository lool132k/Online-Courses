export default function CatalogLoading() {
  return <section className="catalog-page">
    <header className="catalog-intro"><h1>Каталог курсов</h1><p role="status">Загружаем курсы…</p></header>
    <div className="catalog-placeholder" aria-hidden="true">
      <div/><div/><div/>
    </div>
  </section>;
}
