import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL_UPDATED, type Block, type LegalDoc } from "@/content/legal";

/** Таблица прокручивается вбок на телефоне; tabIndex — чтобы прокрутить её и с клавиатуры */
function Table({ head, rows, label }: { head: string[]; rows: string[][]; label: string }) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto rounded-2xl border border-lilac/25 focus-visible:outline-2 focus-visible:outline-lilac"
    >
      <table className="w-full min-w-[640px] border-collapse text-left text-sm">
        <thead className="bg-surface-2">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="px-3 py-2.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-t border-lilac/20 align-top">
              {row.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row" className="px-3 py-2.5 font-medium">
                    {cell}
                  </th>
                ) : (
                  <td key={i} className="px-3 py-2.5 text-text/85">
                    {/^https?:\/\//.test(cell) ? (
                      <a href={cell} rel="noopener" className="break-all text-lilac underline-offset-2 hover:underline">
                        {cell}
                      </a>
                    ) : (
                      cell
                    )}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BlockView({ block, sectionTitle }: { block: Block; sectionTitle: string }) {
  switch (block.type) {
    case "p":
      return <p>{block.text}</p>;
    case "list":
      return (
        <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-lilac">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case "table":
      return <Table head={block.head} rows={block.rows} label={`Таблица: ${sectionTitle}`} />;
    case "note":
      return <p className="rounded-2xl border border-violet/40 bg-violet/10 px-4 py-3">{block.text}</p>;
  }
}

/** Юридический документ: заголовок, содержание со ссылками на разделы и сами разделы */
export function LegalArticle({ doc, children }: { doc: LegalDoc; children?: ReactNode }) {
  return (
    <article className="flex flex-col gap-8 rounded-[2rem] border border-white/10 bg-ink/75 p-6 backdrop-blur-xl sm:p-10">
      <header>
        <nav aria-label="Хлебные крошки" className="text-xs text-muted">
          <Link href="/" className="hover:text-lilac">
            Главная
          </Link>{" "}
          / <span>Документы</span>
        </nav>
        <h1 className="mt-3 text-2xl font-bold leading-tight sm:text-3xl">{doc.title}</h1>
        <p className="mt-3 leading-relaxed text-text/90">{doc.lead}</p>
        <p className="mt-2 text-xs text-muted">Редакция от {LEGAL_UPDATED}</p>
      </header>

      {doc.sections.length > 3 ? (
        <nav aria-labelledby="toc-title" className="rounded-2xl border border-lilac/20 p-4 text-sm">
          <h2 id="toc-title" className="font-semibold">
            Содержание
          </h2>
          <ol className="mt-2 flex flex-col gap-1">
            {doc.sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-lilac underline-offset-2 hover:underline">
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      ) : null}

      {doc.sections.map((s) => (
        <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="scroll-mt-36">
          <h2 id={`${s.id}-title`} className="text-lg font-bold sm:text-xl">
            {s.title}
          </h2>
          <div className="mt-3 flex flex-col gap-3 text-sm leading-relaxed text-text/90">
            {s.blocks.map((b, i) => (
              <BlockView key={i} block={b} sectionTitle={s.title} />
            ))}
          </div>
        </section>
      ))}

      {children}
    </article>
  );
}
