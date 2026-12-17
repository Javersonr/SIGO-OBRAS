# Testes SQL do financeiro (0154-0158, 0185, 0186, 0188, 0191 e 0192)

Postgres em WASM (PGlite) com o recorte real das migracoes. Sem Docker, sem tocar em producao.

    cd supabase/tests/financeiro
    npm i --no-save @electric-sql/pglite
    node t0155.mjs   # idem t0154, t0156, t0157, t0158, t0185, t0186, t0188, t0191, t0192, tall
    COM_0186=1 node t0185.mjs   # os testes da 0185 contra a agente_despesas_lancar da 0186
