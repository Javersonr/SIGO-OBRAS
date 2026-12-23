# Repasse da consulta de notas para a Receita

A Receita (NFeDistribuicaoDFe) só aceita TLS 1.2 e pede o certificado do cliente **depois** de receber
o pedido (renegociação). As edge functions do Supabase não fazem isso; o Node faz. Este programa roda
no VPS, recebe a consulta da função `dfe-consultar`, repassa a **um** endereço fixo da Receita e
devolve a resposta. Não declara nem manifesta nada.

**Segurança:** a chave do A1 passa pela memória do VPS a cada consulta. Ela não é gravada em disco,
log, swap nem despejo de memória. Quem controla o VPS consegue capturá-la: mantenha o servidor
atualizado e o acesso restrito. O acesso exige senha longa, e o nginx só aceita HTTPS.

## Instalar no VPS (como root)

Requisito: Node 18 ou mais novo em `/usr/bin/node` (`node -v`).

1. Copiar `servidor.mjs` para `/opt/sigo-dfe-repasse/`, `sigo-dfe-repasse.service` para
   `/etc/systemd/system/` e `nginx-dfe.conf` para `/etc/nginx/snippets/sigo-dfe-repasse.conf`.
2. Criar a senha (não repetir se o arquivo já existir):

   ```sh
   umask 077; echo "DFE_REPASSE_TOKEN=$(openssl rand -hex 32)" > /etc/sigo-dfe-repasse.env
   ```

3. `systemctl daemon-reload && systemctl enable --now sigo-dfe-repasse`
4. No bloco `server` com HTTPS (`listen 443 ssl`) de `api.sigoobras.com.br`, antes do `location /`:
   `include /etc/nginx/snippets/sigo-dfe-repasse.conf;`. Depois `nginx -t && systemctl reload nginx`.
5. Conferir: um POST em `https://api.sigoobras.com.br/dfe/consultar` sem senha tem de responder
   **401**; o conector (`/functions/v1/mcp`) tem de continuar respondendo como antes.

## Ligar o SIGO

Segredos das edge functions: `DFE_REPASSE_URL=https://api.sigoobras.com.br/dfe/consultar` e
`DFE_REPASSE_TOKEN` (o mesmo do passo 2). Depois, implantar `dfe-consultar`.

## Desligar

`systemctl disable --now sigo-dfe-repasse` e tirar o `include` do nginx. O botão passa a avisar que o
repasse está fora do ar; nada mais depende dele.

Testes: `node --test supabase/functions/_shared/dfe/repasse.test.ts` (Receita simulada).
