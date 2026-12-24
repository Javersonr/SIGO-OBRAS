# Guias da concessionária: Anexo 10 (guindauto) e Anexo 16 (veículos)

Data: 23/12/2026. Ramo: `feat/campo-guias`, a partir da `master` com a 0196 no ar.
Situação: desenho aprovado pelo dono em 23/12/2026 (parte 5). Segunda entrega da página do celular; a primeira é o checklist do caminhão (`2026-12-23-campo-checklist-caminhao-design.md`), que esta especificação supõe conhecida.

Uma vez por mês, quem opera o munck, com o técnico de segurança ao lado, responde no celular os itens dos dois guias da ET-VCTE-0832. O que depende de laudo, data e documento o sistema responde sozinho. O escritório imprime a folha igual à da concessionária.

## 1. A regra número 1

Quem usa a página do celular lê pouco. Vale aqui tudo o que vale no checklist: uma pergunta por tela, desenho grande, BOM e RUIM, frases curtas, sem som, nada para digitar. O texto oficial do item aparece pequeno embaixo da frase simples, para o técnico. Foto só no que está RUIM.

## 2. Em números

103 itens: 69 do Anexo 10 e 34 do Anexo 16. A pessoa responde 83 (56 e 27); o sistema, 20 (13 e 7). Caminhão sem munck tem só o Anexo 16.

| Como é respondido (`como`)                                        | Anexo 10 | Anexo 16 | Quem responde |
| ----------------------------------------------------------------- | -------- | -------- | ------------- |
| `dia`: também é visto no checklist do dia                         | 29       | 18       | pessoa        |
| `mes`: só no guia                                                 | 27       | 9        | pessoa        |
| `laudo`: teste que o laudo anual tem de trazer                    | 9        | 0        | sistema       |
| `data`: laudo, revisão, licenciamento, idade, cabine no documento | 4        | 7        | sistema       |

## 3. O modelo (`cam_guia_modelo`, versão 1)

Os itens saem prontos de `modelo_v1.json` e os lugares de `lugares_v1.json` (gerados; entram na migração por programa, nunca copiados à mão). Trocar a norma é acrescentar uma versão; guia antigo não muda.

Campos de cada item, na ordem das folhas:

- sempre: `chave` ("10.05"), `anexo` (10 ou 16), `n`, `texto` (o oficial), `como`, `area` (`munck`, `caminhao`, `escada`, `escada_mao`), `para`, `so_corretiva`;
- nos 83 da pessoa: `lugar`, `ordem` (dentro do lugar), `nome`, `dica`, `defeitos` (2 a 4), `desenho` e, conforme o caso, `item` (a chave do problema) ou `qual` `{ titulo, opcoes: [{ rotulo, item }] }`; `quando` (`cabine`, `escada`, `controle_remoto`); `nao_tem: true` (só esses mostram NÃO TEM); `mexe: true` nos 21 em que é preciso ligar ou mexer o munck para responder;
- nos 20 do sistema: `controle` (seção 6), `teste: true` nos 9 do laudo, `nome` nos testes, `quando`.

`item` é a chave do checklist do dia (`munck_braco_cesto`) quando o mesmo defeito já tem toque lá, ou `guia:<chave>` quando o item só existe no guia. É o que faz "É o mesmo?" funcionar entre o checklist e o guia: **mesmo defeito, mesmo destino**.

Lugares, na ordem da tela: Braço, torre e gancho (16); Sapatas e aterramento (7); Óleo, bomba e filtros (15); Comandos (11); Placas e relógios (7); Volta no caminhão (10); Cabine do motorista (9); Cabine da turma (4); Escadas (4).

## 4. O celular

### 4.1 O cartão GUIA DO MÊS

Aparece no início, depois das tarefas do dia e antes de AVISAR DEFEITO, só com os guias ligados (`base.guia`). Quem vê: quem confere o caminhão ou o munck (seção 13); quem não está em lista nenhuma; todos, se ninguém tem esses papéis.

- Falta: "GUIA DO MÊS", detalhe "Até o dia 31". Só fica escuro (a próxima tarefa) quando as do dia estão feitas e há rascunho ou faltam 7 dias ou menos para o mês acabar.
- Começou: "CONTINUAR", com "Faltam 40".
- Feito: certo verde e "Feito dia 12 por Pedro". Tocar não recomeça: só mostra um recado com isso. O guia do mês é um só.

### 4.2 O caminho

1. **Quem é o técnico que está com você?** Os nomes, um por linha, e NENHUM. Não aparece se ninguém foi cadastrado como técnico ou se quem está no celular já é um deles. NENHUM segue: o escritório vê "sem técnico".
2. **Os lugares.** Uma linha por lugar, com o desenho, o nome e "Faltam 16" ou PRONTO. O primeiro que falta fica escuro. Tocou, abre a primeira pergunta sem resposta.
3. **A pergunta.** Desenho, nome, dica, texto oficial pequeno, RUIM e BOM; NÃO TEM pequeno, só em `nao_tem`. Terminou o lugar, volta à lista.
4. **RUIM:** se tem `qual`, "Qual pneu?" primeiro; depois a mesma sequência do checklist: É o mesmo? (se há problema aberto da mesma chave), foto, O que tem?, e, no item que não para, "Dá para usar até o conserto?" (`limpador_buzina_re` e `farois_lanternas` perguntam noite ou chuva, como no dia). Se parou, a tela vermelha NÃO USE aparece na hora, e CONTINUAR segue o guia.
   **Munck parado por defeito não se mexe:** com o munck parado por um problema que não é do Sistema (laudo e data não contam), as perguntas com `mexe` esperam o conserto. Elas não aparecem nem contam em "Faltam"; o lugar em que só faltam elas mostra "Depois do conserto" e não abre pergunta de mexer; quando só faltam elas no guia inteiro, a tela amarela diz O RESTO FICA PARA DEPOIS ("O munck está com defeito." e "Consertou? Abra o guia de novo e termine."), PRONTO volta ao início, e o cartão do início mostra "Depois do conserto" e não chama. O guia não fecha: continua no celular, e as perguntas voltam quando o munck é liberado. O defeito que a pessoa já está contando não some no meio. Virou o mês, vai como não terminado.
5. **Fim.** Respondeu o último item, o guia vai sozinho: "GUIA DO MÊS PRONTO", com quantas coisas ruins e o que não pode ser usado.

**ELE LIBEROU, com laudo ou data:** o que é do Sistema (origem `documento`) não é defeito que o gestor possa negar. "O que Fulano disse?" tem um botão só, JÁ ESTÁ EM DIA, e "Ele não liberou este" continua. Vai como `consertado`, sem mudança no banco: vale até a conferência da manhã seguinte. O escritório lê "disse por telefone que já está em dia".

Voltar anda uma pergunta para trás dentro do lugar; no começo dele, volta à lista; na lista, volta ao início e o rascunho fica. Lugar PRONTO pode ser aberto de novo: passa só pelo que foi BOM ou NÃO TEM. O que saiu RUIM já foi para o gestor e não volta.

### 4.3 Parar e continuar

O rascunho é da pessoa (CPF) e do caminhão, e vale até o fim do mês. Passou o mês (pelo relógio do celular, ao abrir ou voltar à página), vai como não terminado, com o que tem. Rascunho do guia não fecha na virada do dia. Cada RUIM viaja na hora, em registro próprio, com a foto; as respostas ficam no rascunho até o fim. Tudo funciona sem internet.

### 4.4 O que vai para o servidor

```
{ id, tipo: "problema", dados: { caminhao_id, origem: "guia", guia_item: "10.02", item: "munck_braco_cesto" | "guia:10.05",
    texto, da_para_usar?, noite_ou_chuva?, modelo_versao, feito_em, feito_por, arquivos } }
{ id, tipo: "guia", dados: { caminhao_id, modelo_versao, terminado, inicio, fim|null, sem_internet, tecnico_id|null, feito_por,
    itens: [{ chave: "10.02", resposta: "conforme"|"nao_conforme"|"nao_se_aplica", em, problema_id?, item?, texto?,
              da_para_usar?, noite_ou_chuva? }], arquivos: [] } }
```

`modelo_versao` no problema é a do checklist (a chave é de lá ou começa com `guia:`); no guia, a do guia. Só vão os itens respondidos. `texto`: na chave do dia, "Soldas do munck: Trinca na solda" (o título do problema é o do toque do dia); em `guia:`, só "Faz barulho" (o título já é o nome do item). Com `qual`, o rótulo entra: "Óleo de freio: Está baixo". "É o mesmo" manda `registro` `de_novo` com `problema_id`, como no checklist, e o item do guia aponta para esse problema.

### 4.5 As áreas

Duas áreas novas de parada: `cesto` (NÃO USE O CESTO) e `escada_mao` (SEPARE A ESCADA DE MÃO. NÃO USE). `parado` do caminhão ganha as duas chaves; a tela de início mostra uma faixa por área.

## 5. O que chega (servidor)

`_cam_receber_guia` guarda o guia e as 103 (ou 34) linhas:

- **mês** = mês de Brasília do `inicio` corrigido; **anexos** = {10,16} se `tem_munck`, senão {16};
- resposta da pessoa vale sempre; `nao_conforme` sem problema conhecido cria o problema dali (origem `guia`), como no checklist;
- item com `quando` que a ficha diz não ter e que ninguém respondeu: `nao_se_aplica`, origem `ficha`. `controle_remoto` só é "não tem" quando a ficha diz **não**; sem informação, pergunta;
- `nao_se_aplica` só em item com `nao_tem` ou `quando`; fora disso, o registro fica separado como não entendido;
- os 20 do sistema: calculados por `_cam_controles(caminhão, dia do fim)`, origem `laudo` ou `data`, com o texto ("Laudo de 10/03/2026, vale até 10/03/2027") e o documento;
- item sem resposta: `sem_resposta`;
- **cabeçalho congelado** no guia (empresa, endereço, placa, ano, marca, modelo, locado, munck, cesto, escada, cabine);
- **tempo de resposta** = soma dos intervalos entre as respostas, cada um até 5 minutos;
- **vale o primeiro** guia terminado do caminhão no mês, pela ordem de chegada; os outros ficam guardados.

Guia não muda depois. O conserto aparece na coluna de observações da folha impressa depois dele, com a data, sem apagar o Não Conforme. Se o documento que resolveu foi anulado depois, a folha não diz que foi consertado: vale o que entrar no lugar dele. O guia que parou no meio mostra só as fotos tiradas até a última resposta dele.

## 6. Laudos e datas (`_cam_controles`)

Uma função só diz a situação de cada controle do caminhão. Dela saem a tela do escritório, os 20 itens do guia, os problemas "vistos pelo Sistema" e os avisos.

| Controle                                     | Quando existe       | Fica ruim quando                                                 | Área     | Para? |
| -------------------------------------------- | ------------------- | ---------------------------------------------------------------- | -------- | ----- |
| `laudo_munck`                                | tem munck           | falta, reprovado, vencido, ou sem um dos 9 testes (`incompleto`) | munck    | sim   |
| `laudo_cesto`                                | tem cesto           | falta, reprovado, vencido                                        | cesto    | sim   |
| `laudo_escada`                               | tem escada          | falta, reprovado, vencido                                        | escada   | sim   |
| `revisao_munck`                              | tem munck           | falta, vencida (data ou horímetro)                               | munck    | não   |
| `revisao_veiculo`                            | sempre              | falta, vencida (data ou KM)                                      | caminhao | não   |
| `oleo_filtros`                               | sempre              | falta, vencida (data ou KM)                                      | caminhao | não   |
| `licenciamento`                              | sempre              | vencido                                                          | caminhao | sim   |
|                                              |                     | sem data no cadastro                                             | caminhao | não   |
| `cabine_documento`                           | tem cabine da turma | não está no documento                                            | caminhao | sim   |
|                                              |                     | ninguém informou                                                 | caminhao | não   |
| `idade_veiculo`                              | sempre              | passou do limite (15 anos; leve ou médio, 10), ou sem o ano      | caminhao | não   |
| `idade_munck`, `idade_cesto`, `idade_escada` | tem o equipamento   | passou de 15 anos, ou sem o ano                                  | a dele   | não   |

Situações: `em_dia`, `vence`, `vencido`, `falta`, `reprovado`, `incompleto`, `fora` (cabine). Só `em_dia` e `vence` valem Conforme. `vence` = até 30 dias; por KM, faltam até 1.000; por horímetro, até 20 horas; na idade, o último ano. A idade vale até 31/12 do ano de fabricação mais o limite (o cadastro só tem o ano). Vale o documento mais novo não anulado, com data até o dia da conta. Revisão lançada só com horas ou só com KM precisa do número de hoje: sem ele o controle fica em `falta` ("Faltam as horas de hoje do munck", "Falta a KM de hoje do caminhão"), e o lançamento pede também o dia da próxima.

Item do guia → controle: 10.30 `laudo_munck` (aprovado e no prazo, mesmo sem um teste); os 9 testes `laudo_munck` com o teste marcado; 10.47 e 10.66 `revisao_munck`; 10.68 o pior entre `idade_munck` e `idade_cesto`; os do Anexo 16 pelo campo `controle`.

### 6.1 Problema visto pelo Sistema

Com os guias ligados, controle ruim vira **um** problema: origem `documento`, chave `doc:<controle>`, visto por "Sistema". Nasce ao ligar, ao lançar documento, ao salvar o equipamento, ao chegar um guia e todo dia às 6h30. Caminhão sem uso não ganha problema novo, e a mensagem da tarde não cobra os que ele já tem.

- **Fecha sozinho** quando o controle fica bom (ou o caminhão deixa de ter o equipamento, ou os guias são desligados, ou o caminhão é desativado, apagado ou sai do checklist, com "Não se aplica mais: ..."): entra um conserto por `escritorio`, com quem lançou. O desativado fecha na rotina das 6h30; se o caminhão voltar, os avisos nascem de novo. `cam_registrar_conserto`, "Não é defeito" e "É o mesmo" recusam esses problemas: "Este aviso fecha sozinho quando o documento ou a data nova entra em Guias."
- **Piora:** se passa a parar (faltava a data e agora está vencido), entra um registro `piorou` com `da_para_usar = false`.
- **Idade:** só aceita a decisão `troca`, com a data da troca do equipamento, sem limite de 30 dias, sem adiamento, podendo remarcar. Conta como programada até lá. Nunca para.

## 7. O banco (migração `0199_campo_guias.sql`)

Só acrescenta. Com os guias desligados, tudo responde como hoje. As funções novas e as recriadas ficam fechadas como na seção 18 da 0196; as tabelas novas ganham RLS, `revoke`, `cam_imutavel` e `referencias_da_empresa`.

**Colunas:** `cam_config.guias`, `guias_ligado_em`, `guias_por`. `cam_ficha`: `ano_fabricacao`, `leve`, `horimetro`, `horimetro_em`, `controle_remoto` (nulo = ninguém disse), `munck_|cesto_|escada_|cabine_` + `fabricante`, `ano`, `serie`, `munck_capacidade`, `cabine_no_documento` (nulo = ninguém disse), `cabine_lugares`. `cam_problema`: `so_troca`, `guia_item`. **Checks que crescem:** papéis `tecnico`, `supervisor`, `engenheiro` e `almoxarife` (por empresa, com funcionário e sem caminhão; um por pessoa), origem `guia` e `documento`, área `cesto` e `escada_mao`, decisão `troca` (com `data_limite`), `cam_conserto.por_papel` `escritorio`.

**Tabelas:** `cam_guia_modelo(versao, norma, lugares, itens)`; `cam_documento` (tipo: `laudo_munck|laudo_cesto|laudo_escada|revisao_munck|revisao_veiculo|oleo_filtros|licenciamento`; dia, validade, km, proximo_km, horimetro, proximo_horimetro, responsavel, registro, aprovado, testes, arquivo_ref, observacao, por); `cam_documento_registro` (`entrega` com quem recebeu, `copia` no veículo, `anulado` com motivo); `cam_guia`; `cam_guia_item`.

**Funções do escritório** (sessão da pessoa; `visualizar` lê, `editar` grava):

```
cam_guias(p_empresa_id uuid, p_mes date) -> { ligado, ligado_em, checklist_ligado, posso_editar, mes, hoje,
  tecnicos: [{id, nome}], equipe: [{id, nome, papel}], funcionarios: [{id, nome, funcao}], testes: [{chave, nome}],
  faltas: [{grave, tipo, caminhao_id, texto}], vai_parar: [{caminhao_id, caminhao, area_nome, texto}],
  caminhoes: [{ id, apelido, placa, marca, modelo, ano, km_atual, sem_uso, ficha,
    guia: null | {id, terminado, por, tecnico, inicio, fim, segundos, rapido, conformes, nao_conformes, nao_se_aplica, sem_resposta,
                  sem_internet, cpf_confere, celular_de, fora_da_lista, outros, anexos},      -- anexos: os que este guia tem, [10, 16] ou [16]
    controles: [{chave, nome, area, situacao, para, vence, texto, documento_id, entrega: {dia, quem}|null, copia: {dia}|null}] }] }
cam_guia_ver(p_guia_id uuid) -> { id, caminhao_id, caminhao, mes, terminado, vale, versao, norma, anexos, cabecalho, por, cpf_confere,
  celular_de, tecnico, inicio, fim, segundos, sem_internet, chegou_em, fora_da_lista,
  itens: [{ chave, anexo, n, texto, resposta, origem, observacao, arquivos,
            problema: null | {id, situacao, titulo, texto, visto_em, data_limite, conserto: {dia, feito}|null} }] }
cam_documentos(p_caminhao_id uuid) -> [{ id, tipo, nome, dia, validade, km, proximo_km, horimetro, proximo_horimetro, responsavel,
  registro, aprovado, testes, arquivo_ref, observacao, por, em, entrega, copia, anulado: {motivo, por, em}|null }]
cam_documento_lancar(p_caminhao_id uuid, p_tipo text, p_dados jsonb) -> { id }
cam_documento_registrar(p_documento_id uuid, p_tipo text, p_dados jsonb) -> { ok }     -- entrega {dia, quem}, copia {dia}, anulado {motivo}
cam_equipamento_salvar(p_caminhao_id uuid, p_dados jsonb) -> { ok }                    -- só as chaves que vierem
cam_equipe_salvar(p_empresa_id uuid, p_pessoas jsonb) -> { ok }                        -- a lista inteira: [{funcionario_id, papel}]
cam_guias_ligar(p_empresa_id uuid, p_ligar boolean) -> { ligado }
```

Regras de `cam_documento_lancar`: `dia` até hoje; laudo pede responsável, registro e resultado, `validade` até um ano depois do `dia` (sem ela, um ano), arquivo obrigatório em `laudos/<empresa>/`; revisão e óleo pedem `validade` ou `proximo_km` (veículo) / `proximo_horimetro` (munck); óleo e filtros pedem a foto da etiqueta; licenciamento pede `validade`. `cam_guias_ligar` recusa sem o checklist ligado; o que falta e o que vai parar é só aviso, dito antes na tela.

**Baixa do celular:** `cam_baixar` ganha `guia`: nulo, ou `{ mes: "2026-12", ultimo_dia: "2026-12-31", versao, lugares, itens (só os 83), tecnicos: [{id, nome}] }`. O caminhão ganha `tem_cabine`, `tem_controle_remoto` (true, false ou nulo), `guia: {por, em}` ou nulo (o que vale no mês), e `parado.cesto`, `parado.escada_mao`.

**Avisos do fim da tarde** ao gestor, só com os guias ligados: laudo, revisão, licenciamento e óleo que vencem em 30, 15, 7, 3, 1 ou 0 dias; caminhão sem o guia nos 7 últimos dias do mês; laudo aprovado sem a entrega à concessionária ou sem a cópia no caminhão. O que já venceu ou falta vem por último: é o que também está em Irregular, para onde vai o que não couber na mensagem.

**Relatórios dos caminhões: não mudam** (decisão do dono, 23/12/2026). Os avisos do Sistema (laudo, data, idade) não são defeito visto por ninguém, e não podem entrar nos números do mês: `cam_relatorio_mes` é recriada só com `p.origem <> 'documento'` em `problemas`, `passou_da_data` e `horas_parado`. O resto dela e a parte Mês ficam como estão no ar; o guia do mês, o tempo e o "rápido demais" aparecem só na parte Guias. `rapido` = menos de 3 segundos por item respondido.

**Rotina** `cam_controles`, todo dia às 9h30 UTC: `cam_controles_rodar()`, em cada empresa com checklist e guias ligados.

## 8. O escritório

Aba Caminhões, parte nova **Guias**, entre Irregular e Cadastro.

- **No alto:** o mês, a chave de ligar (ao ligar, diz o que vai parar e pede confirmação) e quem inspeciona (seção 13).
- **Por caminhão:** o guia do mês (Feito, Não terminado, Falta), com Ver, Imprimir Anexo 10 e Imprimir Anexo 16; os laudos e datas com semáforo (vermelho vencido ou faltando, amarelo vence em até 30 dias, verde em dia) e Lançar; Entregue à concessionária e Cópia no caminhão; Dados do equipamento.
- **Ver:** primeiro o que está Não Conforme, depois o resto por anexo; quem fez, com que técnico, quanto tempo; "Respondeu rápido demais" quando `rapido`.
- **Irregular:** o que só se resolve com o documento ou a data nova fica no grupo "Laudos e datas", fora do número vermelho da aba, que conta o que espera decisão. Problema do Sistema mostra "Abrir laudos e datas" no lugar dos botões de decisão, menos nos que podem ser programados; idade mostra só "Marcar a troca"; escada de mão mostra "Com o almoxarife".
- **Hoje:** laudo que falta não esconde "Falta o checklist", e o que está parado entra na palavra: "Pode sair, sem o cesto", "sem a escada de mão".

**A folha (PDF, A4).** Faixa verde com o título, os campos do cabeçalho e a tabela ITEM, Conforme, Não Conforme, Não Aplica, Observações, na ordem e com os textos da folha original, sem marca nenhuma. X na coluna. Observações: o defeito, "Consertado em 12/12/2026" e o texto do laudo ou da data. No pé: quem preencheu, com que técnico, dia e hora, a revisão da norma e a página. Item sem resposta sai em branco.

O defeito vindo de "Qual pneu?" já diz no nome qual é o pneu: ao lado do nome ("Pneus de trás, lado do passageiro"), o texto sai sem repetir ("Arame aparecendo"), no escritório e nas mensagens. O registro e a folha guardam o texto inteiro.

## 9. O que muda no que está no ar

Funções recriadas a partir do texto da 0196, com o mínimo de mudança: `_cam_situacao` (`troca`), `_cam_item` e `_cam_bom_depois` (chaves `guia:`), `_cam_problema_criar`, `_cam_receber_problema` (origem `guia`), `_cam_processar`, `_cam_area_nome`, `_cam_caminhao_json`, `cam_baixar`, `cam_decidir`, `cam_registrar_conserto`, `cam_irregular`, `_cam_avisos_tarde_empresa`, `_cam_problema_json` e `cam_salvar_ficha`; e, pela seção 13, `_cam_receber_checklist`, `_cam_receber_vistoria` e `cam_cadastro`. `cam_ligar` passa a conferir os laudos e as datas de todos os caminhões ao religar o checklist: fecha o que ficou bom e cria o que venceu enquanto estava desligado. A função `portal-campo` não muda, e `cam_relatorio_mes` só ganha o filtro da seção 7. Os testes da 0196 rodam inteiros com a 0199 aplicada.

## 10. Segurança

O celular não manda origem `documento` nem decide nada novo. O telefone não solta o que é do Sistema para sempre: a rotina e a tela continuam mostrando até o documento entrar. Repositório público: textos da norma são públicos; nenhum dado de empresa, pessoa, placa ou laudo em código, teste ou documento.

## 11. Testes que provam

Os 103 textos iguais aos dos PDFs, na mesma ordem (menos as duas correções: "construídos" no 10.65 e o começo do 16.15); a soma por classe e por lugar; caminhão sem cabine, sem escada, sem munck; laudo faltando, reprovado, vencido, vencendo, anulado e sem um dos 9 testes; cada controle nas suas situações; o problema do Sistema que nasce uma vez, piora e fecha sozinho; idade com `troca` remarcada; a mesma falha vinda do checklist e do guia; dois guias no mês; guia de dezembro que chega em janeiro; guia repetido; virada do mês com rascunho; empresa sem os guias igual a hoje; quem só vê não grava; empresa não alcança a outra; a folha impressa ao lado da original.

## 12. Fora desta entrega

Anexos 12, 13 e 15; ler o laudo com IA; assinatura na tela; ler o horímetro por foto. O OK de quem consertou (TST, almoxarife, supervisor ou engenheiro) antes de o gestor liberar, a entrega de ferramentas com o OK do funcionário e o vale são a entrega seguinte.

## 13. Quem faz o quê

Regra do dono, de 23/12/2026, às 19h18. Muda também o checklist que está no ar, ligado ou não o guia.

| O quê                                                          | Quem                                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Conferir o caminhão e o munck, todo dia, e fazer o guia do mês | motorista (`dirige`) e encarregado daquele caminhão; técnico de segurança (`tecnico`), engenheiro e supervisor, em qualquer caminhão |
| Conferir as ferramentas do caminhão                            | técnico de segurança, engenheiro, supervisor e almoxarife, em qualquer caminhão                                                      |
| Liberar o que parou                                            | o gestor, como já é                                                                                                                  |

- **Papel da empresa:** `tecnico`, `supervisor`, `engenheiro`, `almoxarife`. Um por pessoa, sem caminhão, vale em todos. No celular, a `equipe` de cada caminhão traz também essas pessoas, com o papel delas em `papeis`; por isso nada muda no reconhecimento por nome e CPF sem internet.
- **Quem opera** (`opera`) continua conferindo o munck e fazendo o guia. A pergunta "quem opera o munck?" do checklist aparece para todos que podem conferir o munck.
- **Ferramentas:** enquanto ninguém na empresa tem um dos quatro papéis, vale a regra de antes (turma, encarregado e eletricista; sem ninguém, todos). Com alguém, só eles veem FERRAMENTAS DO CAMINHÃO. MINHAS FERRAMENTAS, do eletricista, não muda nesta entrega.
- **Quem não está em lista nenhuma** (motorista emprestado) continua podendo conferir o caminhão e o munck e fazer o guia; ferramentas, só pela regra acima.
- **`fora_da_lista`** passa a olhar esta tabela: no checklist e no guia, está dentro quem tem `dirige`, `encarregado` ou `opera` naquele caminhão, ou `tecnico`, `engenheiro` ou `supervisor` na empresa; na parte do motorista, `opera` sozinho não basta. Nas ferramentas do caminhão, está dentro quem tem um dos quatro papéis; sem ninguém com eles, vale a regra de antes.
- **Escritório:** uma tela só, "Quem inspeciona", aberta pelo Cadastro e pela parte Guias: escolher a pessoa e a função dela (Técnico de segurança, Supervisor, Engenheiro, Almoxarife), com o que cada uma confere escrito embaixo. `cam_cadastro` e `cam_guias` devolvem `equipe: [{id, nome, papel}]`; `cam_guias.tecnicos` e `cam_baixar.guia.tecnicos` são os de papel `tecnico`.
