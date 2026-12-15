# Assinatura digital A1 dos PDFs — desenho

Data: 15/12/2026. Pedido do Javerson: "um botão para assinar digital as procurações, planilhas e
declarações", com o certificado e a senha do engenheiro, do sócio e do representante legal guardados
em Configurações → Empresa. Respostas dele que fecham o desenho:

- os certificados são **A1** (arquivo .pfx/.p12 com senha);
- os documentos gerados pelo SIGO e pelo Claude **já trazem o nome de quem assina** (representante
  legal, engenheiro/responsável técnico): o SIGO **lê o documento e assina no lugar certo**;
- quem pode usar o certificado de cada pessoa: **os usuários autorizados no cadastro do certificado**;
  toda assinatura fica registrada e o titular recebe aviso;
- planilhas (orçamento, cronograma): **assina-se o PDF**; o Excel continua cópia de trabalho.

## 1. Cadastro — Configurações → Empresa → "Certificados para assinatura"

Cartão novo abaixo de "Dados da Empresa". Só **Admin** (ou dono) da empresa cadastra, muda os
autorizados e remove; os demais usuários veem a lista (sem os autorizados).

Cadastrar: papel (Representante legal, Sócio, Engenheiro / Responsável técnico, Outro), arquivo
.pfx/.p12 (até 100 KB), senha, usuários autorizados (usuários ativos da empresa) e, opcional, o
usuário do SIGO do titular (recebe os avisos). O navegador manda o arquivo e a senha **direto para a
função do servidor** (não passa pelo Storage do cliente). O servidor:

1. abre o .pfx com a senha — senha errada ou arquivo sem chave privada: recusa ("Senha errada ou
   arquivo inválido");
2. confere a validade — vencido ou ainda não válido: recusa;
3. lê do certificado: nome (CN sem o ":CPF/CNPJ"), CPF do titular (e-CPF: fim do CN ou OID
   2.16.76.1.3.1; e-CNPJ: responsável em 2.16.76.1.3.2 e CPF em 2.16.76.1.3.4), tipo (e-CPF/e-CNPJ),
   emissor (AC), se é ICP-Brasil (cadeia com "ICP-Brasil"), série e validade;
4. recusa o mesmo certificado (série + emissor) já cadastrado e ativo na empresa;
5. grava o .pfx no bucket **privado `certificados-assinatura`** (sem nenhuma política para usuários:
   só o servidor lê e grava) e a **senha no Vault** (`certificado_assinatura_guardar_senha`, só
   servidor). Nenhuma tela lê de volta o arquivo ou a senha.

O cartão mostra, por certificado: papel, titular, CPF mascarado (**\*.621.226-**), emissor, validade
com selo ("vence em N dias" a partir de 30 dias; "vencido" em vermelho), autorizados e as últimas
assinaturas. Remover = sai de uso (registro fica), o arquivo e o segredo do Vault são apagados.

## 2. Assinar — aba Arquivos da oportunidade

Botão **"Assinar digitalmente"** em toda linha de PDF (não link) para quem pode anexar arquivos
(mesma regra do "Enviar assinado"). A janela:

1. pede ao servidor os certificados que o usuário pode usar (`listar`);
2. baixa o PDF e lê o texto com posição (pdf.js, já usado no site);
3. acha o bloco de assinatura de cada certificado (§3) e mostra: "SAMIRA … (Representante legal) —
   página 2" marcado; os não achados ficam numa lista à parte, desmarcados, com a opção "assinar no
   fim da última página"; certificado vencido ou não autorizado aparece desabilitado com o motivo;
4. "Assinar (N)" chama o servidor **uma vez por certificado, em sequência** (o servidor tem cerca de
   2 s de CPU por pedido; só abrir um PDF de 20 MB leva 0,4 a 0,7 s). Cada pedido leva o SHA-256 do
   PDF que a janela leu (ou o que o pedido anterior devolveu) e o servidor **só assina esse mesmo
   arquivo** — se mudou no Storage, recusa ("feche e abra de novo"). Para no primeiro erro; o que já
   assinou fica. Dois certificados no mesmo bloco (e-CPF e e-CNPJ da mesma pessoa): só o primeiro vem
   marcado. Ao terminar, o PDF assinado **substitui o arquivo da linha**
   (mesma linha, mesmo nome, mesma pasta) e o selo vira **"assinado"** — o mesmo resultado do
   "Enviar assinado". Sem certificado cadastrado: a janela explica onde cadastrar.

Assinar de novo um PDF já assinado acrescenta a assinatura (atualização incremental: as anteriores
continuam válidas). O certificado que já assinou aquele arquivo pelo SIGO é pulado.

## 3. Onde fica a assinatura (navegador, função pura)

Os PDFs gerados têm o bloco: traço centralizado e, embaixo, **nome** (negrito), cargo, "CPF: …".
Regra:

- junta os pedaços de texto da página em linhas (mesmo y) e as linhas em trechos (quebra quando o
  espaço entre pedaços passa de 2× a altura da letra) — dois blocos lado a lado viram dois trechos;
- compara sem acento, sem maiúscula/minúscula e com espaços normalizados;
- **trecho com o nome**: contém o nome do titular e não é muito maior que ele (até 12 caracteres a
  mais) — o nome dentro do parágrafo ("por intermédio de seu representante legal, SAMIRA…") não
  conta; vale o **último** do documento (o bloco fica no fim);
- sem o nome, vale o trecho curto (até 30 caracteres) com os 11 dígitos do CPF, e o carimbo sobe duas
  linhas (no bloco do SIGO o CPF fica duas linhas abaixo do nome);
- carimbo: 190 × 44 pt, centralizado no trecho, com a base 1,6× a altura da letra acima da linha do
  nome (logo acima do traço), sempre dentro da página;
- blocos lado a lado (três assinantes na mesma linha): os carimbos estreitam até 140 pt (cabe a
  linha fixa mais larga) para não se cobrirem;
- não achou: o usuário pode marcar "fim da última página" (canto inferior direito, acima do rodapé);
- o servidor ainda confere: o carimbo fica dentro da área visível (CropBox) e, se cruzar outra
  assinatura que a página já tenha (deste pedido ou de antes), vai para a direita, a esquerda, cima
  ou baixo dela; sem lugar livre, fica onde estava. Texto fora da horizontal é ignorado na busca;
  página girada (/Rotate) assina, mas o carimbo aparece girado (raro nos documentos do SIGO).

## 4. Servidor — função `assinar-pdf` (nova, `--no-verify-jwt`, valida o JWT por dentro)

Usuário pelo `usuarioDaRequisicao` (mesma guarda da 0182) e vínculo da empresa da sessão. Ações:

| ação          | quem                                                                                        | o que faz                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listar`      | usuário interno da empresa                                                                  | certificados (sem arquivo e senha), `posso_usar`, `pode_gerenciar`; para Admin também autorizados, usuários da empresa e as últimas 30 entradas do registro |
| `cadastrar`   | Admin/dono                                                                                  | §1                                                                                                                                                          |
| `autorizados` | Admin/dono                                                                                  | troca autorizados e e-mail do titular (só usuários ativos da empresa)                                                                                       |
| `remover`     | Admin/dono                                                                                  | sai de uso, apaga arquivo e segredo                                                                                                                         |
| `assinar`     | quem pode anexar arquivos em Oportunidades **e** está autorizado em cada certificado pedido | §2 e §5                                                                                                                                                     |

`assinar` recebe `{ arquivo_id, sha256, assinaturas: [{ certificado_id, pagina, rect }] }` (uma por
pedido) e devolve o `sha256` do PDF assinado. Confere:
arquivo da empresa da sessão, não apagado, referência do Storage da própria empresa no bucket
`anexos-oportunidade`, PDF de até 20 MB, sem senha de abertura; certificado da empresa, ativo, dentro
da validade, com o usuário autorizado; SHA-256 do PDF igual ao que a janela leu. Assina, grava o PDF novo em
`anexos-oportunidade/<empresa>/<aaaa>/<mm>/<uuid>-<nome>` e troca a linha **só se ela ainda aponta
para o arquivo lido** (senão: "o arquivo mudou enquanto assinava; tente de novo"). O arquivo antigo
fica no Storage.

## 5. A assinatura (PAdES, padrão do gov.br/Adobe)

- **Atualização incremental** acrescentada ao fim do PDF original: campo de assinatura + widget
  visível na página, aparência (o carimbo), dicionário `/Sig` e tabela de referências (tabela clássica
  ou fluxo XRef, o mesmo tipo da última seção do arquivo), com `/Prev`.
- `/Filter /Adobe.PPKLite`, `/SubFilter /ETSI.CAdES.detached`, `/ByteRange` cobrindo tudo menos o
  `/Contents` (16 KB reservados), `/M` com a hora de Brasília.
- CMS SignedData destacado: SHA-256, RSA PKCS#1 v1.5, atributos assinados `contentType`,
  `messageDigest` e `signingCertificateV2` (ordem DER), cadeia de certificados que veio no .pfx.
- Carimbo (texto, sem imagem): "Documento assinado digitalmente / NOME DO TITULAR / Data: dd/mm/aaaa
  hh:mm:ss-0300 / Verifique em https://validar.iti.gov.br".
- O trailer novo copia /Info e /ID lidos do próprio arquivo, seguindo o /Prev (o pdf-lib 1.17 guarda
  o trailer do último fluxo XRef na ordem do arquivo, que num PDF linearizado não é o que vale);
  /Encrypt em qualquer seção da cadeia: "PDF protegido por senha".
- Senha do .pfx com acento: o MAC confere com a senha em UCS-2, mas o OpenSSL 3 e o Windows (AES-256)
  cifram a chave com a senha em UTF-8 e o forge usa um byte por caractere; se o MAC conferiu e a chave
  não abriu, tenta de novo com a senha em UTF-8.
- Bibliotecas no servidor: `node-forge@1.4.4` (a 1.3.1 tem alertas de segurança; PKCS#12, X.509, ASN.1, RSA) e `pdf-lib@1.17.1` (só
  para LER a estrutura do PDF). Nos testes do Node vêm do `node_modules` (devDependencies da raiz).

## 6. Banco — migração 0188 (0181 e 0184–0187 já usados ou reservados em outras branches)

- `certificado_assinatura`: empresa, papel, titular (nome, CPF 11 dígitos), tipo, nome no
  certificado, emissor, ICP-Brasil, série, validade (de/até), referência do .pfx, id do segredo no
  Vault, autorizados (e-mails em minúsculas), e-mail do titular, quem cadastrou, datas, `deleted_at`;
  índice único (empresa, série, emissor) entre os ativos.
- `assinatura_digital_registro`: empresa, evento (`cadastro`, `autorizados`, `remocao`,
  `assinatura`), certificado, titular, e-mail de quem fez, arquivo/oportunidade, nome do arquivo,
  referências antes/depois, SHA-256 do PDF assinado, detalhes, data.
- As duas com RLS ligada e **nenhuma política** + `revoke` de anon/authenticated: só o servidor.
- `certificado_assinatura_guardar_senha(id, senha)`, `certificado_assinatura_senha(id)` e
  `certificado_assinatura_apagar_senha(id)`: SECURITY DEFINER, só servidor (`chamador_eh_servidor`).
- Bucket privado `certificados-assinatura` (100 KB, `application/x-pkcs12`), sem política.

## 7. Registro e aviso

Cada cadastro, troca de autorizados, remoção e assinatura grava uma linha no registro. Na assinatura
feita por outra pessoa, o titular com e-mail cadastrado recebe uma notificação no sino
(`notificacao`, tipo "Sistema"): "Fulano assinou «arquivo» com o seu certificado".

## 8. Erros que o usuário vê

Senha errada/arquivo inválido; certificado vencido; certificado já cadastrado; sem permissão;
não autorizado a usar o certificado de X; PDF protegido por senha; PDF grande demais; arquivo mudou
durante a assinatura; nenhum certificado cadastrado.

## 9. Testes e aceite

- Unidade (node:test, dados sintéticos, certificado de teste gerado no próprio teste): abertura do
  .pfx e dados do titular (e-CPF/e-CNPJ), CMS (assinatura confere com a chave pública, atributos),
  PDF incremental (tabela clássica e fluxo XRef; segunda assinatura preserva os bytes da primeira;
  `ByteRange` exato), regras da função.
- Unidade (Vitest): localização do bloco, leitura com pdf.js falso, regras da janela.
- Integração local: PDF gerado pelo próprio SIGO (declaração) assinado com certificado de teste e
  conferido no **pyHanko** (íntegra e válida, raiz não confiável por ser de teste) e na imagem da
  página (carimbo em cima do nome).
- **Aceite (com o Javerson):** assinar uma declaração real com o certificado dele e conferir em
  https://validar.iti.gov.br e no Adobe Reader antes de usar em licitação.

## Fora deste trabalho

Certificado A3 (token), carimbo do tempo, política de assinatura ICP-Brasil explícita (AD-RB —
entra se o validador do ITI exigir), assinatura pelo conector do Claude, `.p7s` do Excel, aviso
diário de vencimento por e-mail/WhatsApp.

## Publicação (cada passo com o OK do Javerson)

migração 0188 → função `assinar-pdf` → site → cadastro dos certificados → teste no validador do ITI.
