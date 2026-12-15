# Assinatura digital A1 — plano

Desenho: `docs/superpowers/specs/2026-12-15-assinatura-digital-a1-design.md`. Execução nesta sessão,
TDD, um commit por tarefa. Testes do servidor: `node --test "supabase/functions/**/*.test.ts"`;
do site: `npx vitest run` em `apps/web`.

Restrições de todas as tarefas: repositório público (nada de dado pessoal, UUID de empresa ou segredo
em código, teste ou commit); certificado de teste gerado no próprio teste; senha nunca sai do
servidor; nada em produção sem o OK do Javerson.

1. **Núcleo do certificado** — `supabase/functions/_shared/assinatura/certificado.ts` (+ teste):
   `abrirPfx(bytes, senha, forge)` → chave, certificado (DER), cadeia, `dadosDoTitular` (nome, CPF,
   tipo e-CPF/e-CNPJ, emissor, ICP-Brasil, série, validade). Erros: senha/arquivo, sem chave.
   Teste gera .pfx com forge (e-CPF "NOME:CPF" e e-CNPJ com otherName 2.16.76.1.3.2/3.4).
2. **CMS** — `_shared/assinatura/cms.ts` (+ teste): `montarCms({ hash, certificadoDer, cadeiaDer,
assinar })` → DER do SignedData destacado (contentType, messageDigest, signingCertificateV2 em
   ordem DER, SHA-256/RSA). Teste confere a assinatura com a chave pública e os atributos.
3. **PDF incremental** — `_shared/assinatura/pdf-incremental.ts` e `aparencia.ts` (+ testes):
   `prepararAssinatura(pdf, opcoes, pdfLib)` → bytes com `/Contents` reservado e `ByteRange` exato;
   `embutirAssinatura(preparado, cmsDer)`; `jaAssinadoPor(pdf, nomeCampo, pdfLib)`. Tabela clássica e
   fluxo XRef; segunda assinatura preserva os bytes anteriores; PDF cifrado recusado.
4. **Orquestração** — `_shared/assinatura/assinar.ts` (+ teste): `assinarPdf(pdf, assinantes, libs,
agora)` aplica uma assinatura por vez; carimbo com a hora de Brasília.
5. **Migração 0189** — tabelas, funções do Vault, bucket privado; script de conferência
   `supabase/tests/0189_conferencia.sql` para rodar depois de aplicar.
6. **Função `assinar-pdf`** — `regras.ts` (+ teste: papel, autorizados, quem gerencia, retângulo,
   CPF mascarado, nome do arquivo) e `index.ts` (ações listar, cadastrar, autorizados, remover,
   assinar); alias `assinarPdf` no `sigoClient.js`; devDependencies `node-forge` e `pdf-lib` na raiz.
7. **Site: localização** — `apps/web/src/lib/assinatura-digital.js` (+ teste): trechos, nome, CPF,
   retângulo, último da página; `assinatura-digital-pdf.js` (+ teste com pdf.js falso).
8. **Site: telas** — `CertificadosAssinaturaCard.jsx` em Configurações → Empresa;
   `AssinarDigitalDialog.jsx` e o botão na aba Arquivos de `OportunidadeDetalhe.jsx`.
9. **Verificação** — testes, lint, no-undef, build, prettier; integração local com declaração gerada
   pelo SIGO + pyHanko + imagem da página; revisão final do diff.
