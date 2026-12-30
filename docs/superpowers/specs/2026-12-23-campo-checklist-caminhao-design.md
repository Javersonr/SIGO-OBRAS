# Checklist diário do caminhão e vistoria das ferramentas no celular (entrega 1 do campo)

Data: 23/12/2026. Ramo `feat/campo-checklist`. Situação: desenho aprovado pelo dono em 23/12/2026 (vistoria com foto e
checklist do caminhão, 20 pontos), com o que ele pediu no mesmo dia: a foto sai junto com cada OK, a do hodômetro fica
para o fim, o abastecimento entra com o comprovante e a média de km por litro, as ferramentas do caminhão e de cada
eletricista são conferidas todo dia, uma a uma, e a pessoa entra com o nome, o CPF e a placa do caminhão.

Esta especificação cobre só a primeira entrega: checklist do caminhão, munck, vistoria diária das ferramentas,
abastecimento, uso sem internet, decisão do gestor e avisos. Ficam para depois: guias mensais da concessionária, a IA
que confere a ferramenta pela foto, o número de série e a transcrição de áudio.

## 1. A regra número 1: quem usa lê pouco

Pedido do dono em 23/12/2026: "Quem vai mexer nesse aplicativo de checklist diário são pessoas de baixa escolaridade,
tem que ficar o mais simples possível." Vale para toda tela de campo. Na dúvida entre duas soluções, vale a que pede
menos leitura.

1. **Uma pergunta por tela.** Sem lista para rolar, sem menu, sem texto corrido. Um caminho só, com seta de voltar.
2. **Desenho grande** do que é para olhar, em toda pergunta. Nome curto, em letra de 28 px ou mais. Dica de uma linha.
3. **No máximo dois botões**, de 88 px ou mais, sempre com cor, desenho e uma palavra, sempre no mesmo lugar: ruim ou
   não à esquerda, bom ou sim à direita. Nunca só a cor (há quem não distinga verde de vermelho).
4. **Sem som.** "Não precisa de som" (dono, 23/12/2026): o celular não lê nada em voz alta. O desenho, a cor e a frase
   curta têm de bastar sozinhos.
5. **Digita-se o mínimo:** o nome, o CPF e a placa, uma vez por dia. O resto é apontar a câmera, tocar no defeito pronto
   ou falar. A KM e os litros só são digitados, em teclado grande de números, quando não há sinal ou quando a leitura
   errou.
6. **Respondeu, passa sozinho** para a próxima. O progresso aparece em barra e em número ("3 de 22").
7. **Para e continua de onde parou**, no mesmo dia, mesmo se a bateria acabar.
8. **A resposta ocupa a tela inteira:** verde com um certo ("PODE SAIR") ou vermelha com a mão de pare ("NÃO SAIA").
9. Nenhuma mensagem de erro técnica. Toda falha vira uma frase do que fazer: "Sem sinal. Guardado no celular."

O escritório usa texto normal; as telas do gestor precisam funcionar bem no celular, porque ele chega pelo link do
WhatsApp.

## 2. As peças

| Peça        | Onde                                                    | O que faz                                                                                                                            |
| ----------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Banco       | `supabase/migrations/0196_campo_checklist_caminhao.sql` | 25 tabelas `cam_`, regras em SQL, funções do celular (só servidor) e do escritório, avisos, balde privado `campo-arquivos`           |
| Função      | `supabase/functions/portal-campo/`                      | a única porta do celular: confere o celular, repassa ao banco, guarda foto e áudio, lê a KM e os litros, assina as fotos cadastradas |
| Página      | `apps/web/src/campo/`, `apps/web/campo/index.html`      | o aplicativo do campo, em `/campo/`, montado separado do SIGO, funciona sem internet                                                 |
| Escritório  | `apps/web/src/components/caminhoes/`                    | aba "Caminhões" da Segurança do Trabalho: hoje, irregular, cadastro, ferramentas, celulares, mês                                     |
| Teste junto | `supabase/tests/campo/`                                 | banco em memória (PGlite), servidor local e os casos das três camadas                                                                |

A migração 0196 é a fonte das regras: quem escrever tela ou função lê o cabeçalho e a função correspondente antes. Nada
é ligado por ela: `cam_config.ativo` nasce falso em toda empresa.

## 3. Entrada: o nome, o CPF e a placa

Pedido do dono em 23/12/2026: "Tem que começar a pessoa digitar o nome, e CPF, depois a placa do caminhão. Aí abrir as
inspeções."

O escritório tem **um link só para a equipe inteira**, `https://www.sigoobras.com.br/campo/?e=<32 letras e números>`
(`cam_config.link`). Com o checklist ligado, ele aparece em Caminhões > Celulares, em código (QR) para a câmera e no
botão "Copiar o link". Quem tem o link só entra com o CPF de alguém do cadastro e um nome que confira.

1. A pessoa abre o link no celular dela.
2. **"Qual é o seu nome?"** Ela escreve; os nomes da equipe que combinam aparecem embaixo, para tocar.
3. **"Qual é o seu CPF?"** Teclado grande de números. CPF que não existe é avisado ali mesmo.
4. **"Qual é a placa do caminhão?"** O teclado mostra só as teclas que servem para a próxima posição. Depois da terceira
   letra aparecem os caminhões, para tocar. Não achou: "VER OS CAMINHÕES" abre a lista, com os da pessoa primeiro.
5. Abrem as inspeções daquele caminhão (4.1).

Na primeira vez do celular, entre o CPF e a placa, a página ajuda a pôr o ícone na tela inicial.

- **Internet:** só a primeira vez de cada celular precisa. O link diz a empresa, o CPF diz a pessoa, e o aparelho fica
  liberado (`cam_aparelho_liberar`). Depois disso tudo funciona sem internet, também a entrada: o celular confere com a
  equipe e os caminhões que já baixou.
- **Quando pergunta:** nome, CPF e placa, uma vez por dia e a cada troca de pessoa ("Não sou eu").
- **O celular serve a qualquer um da equipe.** Todo registro leva quem fez. O aparelho fica na lista do escritório com o
  nome de quem entrou nele por último pela internet, e o registro feito por outra pessoa mostra de quem é o celular.
- **O CPF dos outros não vai para o celular.** Cada pessoa da equipe vem com `confere`: as 3 primeiras letras do SHA-256
  de `<id do funcionário>:<CPF só números>`, poucas de propósito, para o pedaço não entregar o CPF de ninguém. O celular
  faz a mesma conta com o CPF digitado. Bateram o CPF e o nome (basta uma palavra dele): entra. Bateu só um: pergunta "Você é...?", um por um. Nenhum: entra com o que digitou.
- **CPF que não confere não trava a inspeção.** Ela segue, o registro fica com `cpf_confere` falso, e o escritório é
  avisado. Quem digita o CPF de um colega e diz que não é ele fica com o próprio nome no registro, e o escritório vê de
  quem é o CPF (`cpf_de`). Só a primeira entrada do celular exige um CPF do cadastro.
- **Mais de uma empresa:** a pessoa passa de uma para a outra tocando no link de cada uma. Se a outra não a encontra no
  cadastro, a página diz isso e oferece "FICAR NA <empresa>", a que o celular já usa.
- **Trocar o link** (`cam_link_trocar`): o antigo deixa de valer na hora, e os celulares que já entraram continuam.
- **O segredo do celular** nasce no aparelho (32 bytes de `crypto.getRandomValues`, em base64url), é guardado **antes**
  do pedido, e o banco guarda só o SHA-256 dele. Se a resposta se perder, o mesmo celular repete o pedido e recebe a
  mesma resposta.
- **iPhone:** funciona pelo link, no Safari, igual ao Android (até 24/12/2026 só abria pelo ícone, e quem tocava no link
  ficava preso nos três passos). O ícone é opcional: "COLOCAR NO CELULAR", no fim do início, ensina com desenhos. O que a
  página guarda no Safari não aparece no ícone, então ele só é oferecido com tudo enviado, e a pessoa entra de novo
  nele. No iPhone a página não oferece `manifest`: assim o ícone guarda o endereço com o link.
- **Sem link que sirva**, o botão "LER O CÓDIGO" usa a câmera (`jsqr`).
- **O celular vale** até alguém cancelar, a pessoa em nome de quem ele está ser desligada ou passarem 60 dias sem
  contato. Caiu: a página apaga nomes e lista, pede para entrar de novo, com internet, e **continua enviando** o que
  falta. O que foi feito depois do cancelamento fica separado para o gestor.
- **O QR colado no caminhão** leva `https://www.sigoobras.com.br/campo/?c=<id do caminhão>` e só escolhe o caminhão, no
  lugar da placa.

Ninguém no RH precisa criar acesso ao Portal, e o relatório de atividade dos treinamentos não é tocado.

## 4. O que a pessoa vê

### 4.1 Início

No alto, o caminhão (apelido em letra grande e placa); um toque nele troca de caminhão, pela placa. No pé, o nome da
pessoa com "Não sou eu". No meio, só os botões do papel dela naquele caminhão, um embaixo do outro, com desenho:

- dirige: **CONFERIR O CAMINHÃO**; opera: **CONFERIR O MUNCK**;
- turma, eletricista ou encarregado: **FERRAMENTAS DO CAMINHÃO**. Sem ninguém da turma na lista, o botão aparece para
  quem dirige ou opera. A vistoria de um vale para o caminhão naquele dia;
- eletricista: **MINHAS FERRAMENTAS**. É a mesma vistoria em qualquer caminhão em que ele esteja;
- quem não está na lista daquele caminhão vê os que valem para ele (caminhão, munck se houver, ferramentas);
- sempre, por último: **AVISAR DEFEITO**.

O que já foi feito hoje aparece com um certo verde e a hora ("Feito às 7:12"), mesmo se foi feito em outro celular. O
checklist começado mostra "CONTINUAR". Enquanto faltam fotos das ferramentas para guardar no celular, uma linha avisa
"Baixando as fotos: faltam 12". Caminhão parado: faixa vermelha "CAMINHÃO PARADO" (ou munck, ou escada), com o defeito;
um toque nela abre a tela com LIGAR e ELE LIBEROU. Embaixo, uma linha só: "Tudo enviado" ou "Falta enviar 3. Abra com
internet."

### 4.2 Checklist do motorista

Ordem: (a) "Quem vai operar o munck hoje?" EU ou OUTRA PESSOA, só se o caminhão tem munck ou cesto e a pessoa também
opera, ou ninguém opera na lista; (b) se for EU, os 6 itens do munck; (c) os itens de fora, dando a volta no caminhão, e
depois os da cabine, até 20; (d) "Tem mais alguma coisa estragada?"; (e) a foto do hodômetro; (f) "Abasteceu?"; (g) o
quadro final, com as fotos em miniatura e TERMINAR. Item que não vale para o caminhão (`quando` do modelo) não aparece.

**A foto sai junto com o OK.** Nos itens com foto (14 do caminhão e os 6 do munck), a tela já é a câmera, com o contorno
do que é para enquadrar, e os botões RUIM e BOM embaixo: tocar em qualquer um tira a foto e responde. Nos outros, a tela
é o desenho com os dois botões. "Tirar outra foto" fica pequeno, para quem voltou. "Não consigo tirar foto" pergunta o
motivo (ESTÁ ESCURO, NÃO DÁ PARA CHEGAR PERTO, NÃO TEM) e segue com os dois botões.

A pergunta é sempre a mesma, BOM ou RUIM, também no item com defeito já avisado: aí aparece uma faixa ("Já avisado:
Careca"). Tocou RUIM: "É este mesmo defeito?" NÃO abre outro; SIM soma um aviso. Se o conserto está marcado, pergunta
"Piorou?"; piorou pede foto e "Dá para usar até consertar?". Farol e limpador perguntam de novo se vai rodar de noite ou
na chuva. Tocou BOM: o gestor vê "Já consertaram" na lista, e o defeito continua aberto até ele registrar o conserto.

**"Tem mais alguma coisa estragada?"** é para o que não está em nenhuma pergunta. NÃO segue. SIM pede a foto, o que é
(falando ou escrevendo) e "Dá para rodar assim?", manda o aviso na hora e volta à mesma pergunta, até a pessoa dizer
NÃO.

### 4.3 RUIM: o que está ruim

1. **Foto.** Nos itens com foto, a que saiu no toque de RUIM segue com o defeito e não é pedida de novo; nos outros, a
   câmera abre ("Não consigo tirar foto" segue sem ela). Quem quiser tira mais, até 3.
2. **"O que tem?"** Os defeitos prontos do item (`defeitos` do modelo), em botões. O alto-falante lê um por um e acende
   o que está lendo, para quem não lê. Embaixo, "FALAR": grava áudio (toca para falar, toca para parar, até 60
   segundos); pequeno, "Prefiro escrever".
3. **"Já consertou agora?"** SIM: o item fica bom, marcado como trocado na hora, e o gestor vê na lista. NÃO: segue.
4. Só para farol e limpador: **"Vai rodar de noite ou na chuva hoje?"**
5. O problema é gravado e enviado na hora, sem esperar o fim do checklist. Se impede: tela vermelha **"NÃO SAIA"** (ou
   "NÃO USE O MUNCK"), com LIGAR para o gestor e o substituto, e CONTINUAR, para a pessoa conferir o resto e o gestor
   saber de tudo de uma vez. Se não impede: "Anotado. O gestor vai ver." e segue.

**RUIM largado no meio também avisa.** Virou o dia ou o celular foi desligado antes de a pessoa acabar de contar: vai o
que ela já disse, com a foto. Se não disse nada, o gestor lê "Avisou e não disse o que é". Vale para o checklist, para o
aviso de defeito e para a ferramenta.

### 4.4 Hodômetro e abastecimento

Câmera dentro da página, com um botão redondo grande. Se a câmera da página não abrir, usa a do aparelho
(`<input type="file" accept="image/*" capture="environment">`).

**Hodômetro.** É a foto do fim. Com sinal, a página espera a leitura até 9 segundos ("Lendo o número...") e pergunta "É
este número?" NÃO ou SIM. Sem sinal, sem leitura ou com NÃO, abre o teclado grande. Número menor que o último, ou mais
de 1.000 km acima, volta na pergunta "É este número?", com o último ao lado, antes de aceitar. "Não consigo ver o
número" segue sem KM, com o motivo.

**Abasteceu?** NÃO ou SIM, desde o último checklist. SIM: foto do comprovante, os litros (lidos na foto ou digitados, do
mesmo jeito da KM) e "Encheu o tanque?".

**A média** é de tanque cheio a tanque cheio: os km desde a última vez que encheu, divididos por tudo o que entrou no
tanque depois dela. O celular faz a conta sozinho, também sem internet, com a base que o servidor mandou, e mostra em
letra grande: "3,4 km por litro", com os km andados, os litros e a média da última vez. O banco guarda o que a tela
disse e refaz a conta toda vez que mostra, porque um checklist feito sem internet pode chegar depois do seguinte. Sem
tanque cheio, sem KM ou no primeiro abastecimento não há conta: a tela diz que a média sai na próxima vez que encher.
Média fora de 1 a 15 é número errado: a tela pede os litros mais uma vez e, se continuar, o gestor confere no
escritório, com o comprovante ao lado. A KM é a do checklist, e não a da bomba: a média pode variar um pouco de um dia
para o outro.

### 4.5 A resposta

Com sinal, antes de responder, a página pergunta ao servidor se outro celular deixou defeito em aberto (até 5 segundos).

- **PODE SAIR**, verde. Se só o munck está parado: "PODE SAIR. NÃO USE O MUNCK." Escada parada: "NÃO USE A ESCADA."
- **NÃO SAIA**, vermelho, com vibração. Mostra o defeito e LIGAR. "O gestor já foi avisado" só se o servidor disser.
  **ELE LIBEROU**: "Quem liberou?" (os dois nomes) e "O que ele disse?" JÁ CONSERTOU ou NÃO É DEFEITO. Mandar sair com o
  defeito não é liberação: não existe esse botão.
- Sem sinal: "Guardado no celular. Vai sozinho quando tiver internet."
- Enquanto estiver parado e com sinal, a tela confere de novo a cada 30 segundos: quando o gestor registra o conserto,
  fica verde sozinha.

### 4.6 Munck e avisar defeito

- **Munck:** os 6 itens, com foto em cada um, e a resposta "PODE USAR O MUNCK" ou "NÃO USE O MUNCK".
- **Avisar defeito:** "Onde está o defeito?" (fora, cabine, munck, escada, outra coisa) e o quadro com o desenho de cada
  item daquele lugar; daí em diante é igual a 4.3, com origem `avulso`, sem "Já consertou agora?". "Outra coisa"
  pergunta "Dá para rodar assim?". Se o caminhão para, o aviso sai na hora e a tela pede a foto do painel: a KM daquele
  momento é a base para saber se ele rodou depois.

### 4.7 Vistoria das ferramentas

Uma ferramenta por tela, na ordem do cadastro: a câmera, o nome, "São 6" quando há mais de uma, a **foto cadastrada**
num canto (um toque abre grande, para não haver dúvida de qual é) e os botões RUIM e BOM. O toque tira a foto e passa.

- **RUIM:** "O que aconteceu?" em cinco desenhos.
  - FALTA: "Quantas faltam?", num quadro de números, se há mais de uma. Não pede foto.
  - QUEBROU abre "O que quebrou?" e OUTRA COISA abre "Fale o que tem": a pessoa fala, toca em "Prefiro escrever" ou em
    MANDAR SÓ A FOTO. VENCEU não pergunta nada. A foto do toque vale, e só é pedida se não saiu nele. A tela vermelha
    diz "NÃO USE. Separe e entregue ao encarregado." Vistoria começada na versão de antes e continuada nesta: o que a
    pessoa já falou ou escreveu em OUTRA COISA vale, e não é pedido de novo.
  - PRECISA DE MANUTENÇÃO abre "Fale o que precisa", e a foto é do mesmo jeito. Marca o defeito na hora, e a tela
    vermelha diz "NÃO USE. Separe e mande para o almoxarifado." Só existe nesta vistoria: a das ferramentas com laudo
    (4.8) continua com QUEBROU, VENCEU e OUTRA COISA.
- Ferramenta ruim não para o caminhão: vai para a lista do escritório. No dia seguinte aparece com a faixa "Já avisado";
  se a resposta for BOM, o caso fecha sozinho, com a foto.
- **A que foi para a manutenção** pergunta antes "Já voltou da manutenção?". SIM mostra RUIM e BOM, como nas outras.
  NÃO, quando ela é uma só, passa para a próxima, sem foto, e ela continua na lista do escritório. Quando são várias
  iguais, a tela diz "Olhe as outras" e mostra RUIM e BOM para as que ficaram: BOM não tira da lista a que não voltou, e
  RUIM também não (ver "Várias iguais" em 5). Se o escritório fez o envio (9.1), a pendência chega com quantas estão
  fora: a tela diz "Olhe a outra" ou "Olhe as outras 2", "Quantas faltam?" só conta as que ficaram, e, se foram todas,
  o NÃO passa direto para a próxima.
- "Não consigo tirar foto" abre os motivos. "Não está aqui" já é a resposta: vai como FALTA. "Está escuro" duas vezes
  seguidas, ou "A câmera não abre" uma vez: a página para de pedir, até a pessoa tirar uma. "Não dá para chegar perto"
  não desliga o pedido: na primeira vistoria de verdade, esse motivo deixou metade das ferramentas sem foto.
- **O gestor escolhe de quais quer a foto:** todas (como vem), dez sorteadas por dia ou só as ruins. O sorteio sai do
  número da vistoria: fechar e abrir não muda as sorteadas.
- No fim, "TUDO CERTO" ou "ACABOU", com o que falta e o que não é para usar, e TERMINAR.

O cadastro traz os nomes curtos, já marcados como do caminhão, do eletricista ou dos dois, a partir das listas que o
SIGO guarda e do Anexo 08 da concessionária; o escritório só corrige e põe as fotos.

### 4.8 Vistoria das ferramentas com laudo (0207)

É outra vistoria, curta e separada da de todo dia: só as ferramentas marcadas com **laudo** no cadastro. Serve para
conferir o que vai ao laboratório e o que está para vencer. Não abre nem fecha pendência e não conta como a vistoria do
dia. O cartão é FERRAMENTAS COM LAUDO.

- **Onde:** em cada caminhão (as do caminhão e as dos eletricistas) e no **ESTOQUE**, que não é caminhão nenhum. Na tela
  da placa, antes de digitar, aparece a linha ESTOQUE para quem confere ferramenta; se ninguém está marcado em caminhão
  nenhum, aparece para todos. Ela fica **em cima do teclado**, que não rola: embaixo do campo, em celular baixo, ficava
  escondida. No estoque o cartão dos laudos é a única tarefa. A ferramenta marcada só com laudo (nem do caminhão, nem
  do eletricista) aparece só no estoque.
- **Cada ferramenta:** "Quantas tem aqui?", em quadrados de 1 a 8, com MAIS e NÃO TEM. Depois, uma unidade por vez: a
  foto com BOM ou RUIM; se RUIM, "O que aconteceu?" (QUEBROU, VENCEU, OUTRA COISA) e a observação; em seguida "Agora a
  etiqueta do laudo", com a foto de perto ou NÃO TEM ETIQUETA; e "Dá para ler?", com a foto na tela. NÃO tira outra,
  uma vez por unidade; no segundo NÃO a etiqueta está mesmo apagada, e a foto vai assim (o escritório vê). A foto da
  etiqueta é menos apertada que as outras, para dar para ler o número e a data. Enquanto a foto é guardada, NÃO TEM
  ETIQUETA e "Não consigo tirar foto" esperam: o toque chegaria antes da foto, e ela se perderia.
- **Tacógrafo:** no caminhão que tem tacógrafo ele entra no fim da lista, sem perguntar quantos: a foto dele e a do
  certificado.
- **Registro:** vai um por ferramenta, tipo `laudo`, assim que ela fica pronta: `vistoria_id` (o mesmo em todas da
  vez), o lugar (`caminhao_id` ou `"estoque"`), a chave (o número da ferramenta ou `tacografo`), quantas, as unidades
  (boa ou ruim, com o texto) e os arquivos. Os pontos das fotos são a chave (a ferramenta), `laudo:<chave>` (a etiqueta)
  e `audio:<chave>` (o que a pessoa falou). O último leva `terminou`. Se a lista encolheu no meio (o escritório tirou a
  marca de uma ferramenta) e nenhum registro levou `terminou`, o TERMINAR manda um registro só de aviso, com a chave
  `fecho`: o banco conta como terminou, e não como ferramenta.
- **Parar e continuar:** a pessoa pode sair no meio e voltar outro dia; o rascunho vale 7 dias. Vencido o prazo, o que
  já foi visto da ferramenta largada no meio vai junto. Depois de terminada, o cartão diz "Feito dia 20/02 por Beto" por
  30 dias, e um toque pergunta se é para conferir de novo.
- **No banco:** `cam_laudo_item` (uma ferramenta de um lugar, como a pessoa viu), `cam_laudo_unidade` (cada uma) e
  `cam_laudo_etiqueta` (o número e o vencimento que o escritório lê na foto; vale a última). O escritório lê com
  `cam_laudos`, `cam_laudo_ver` e `cam_laudo_anotar`. O número da vistoria nasce no celular: por isso **toda leitura
  filtra pela empresa**, e o mesmo número mandado por outra empresa não mistura nem esconde nada.
- **Voltar atrás:** se for preciso, primeiro se tira a marca de laudo das ferramentas (o cartão some, e a página fecha
  sozinha os rascunhos). A página de antes não conhece rascunho de laudos de caminhão e quebraria com ele: o site só
  volta com a guarda que ignora o que não conhece.

### 4.9 Data, hora e lugar na foto

Toda foto tirada na página leva, numa faixa preta **embaixo da imagem** (não cobre nada do que foi fotografado), a
data, a hora e a coordenada do celular, com a margem de erro: `28/12/2026 18:52 · -15.79390, -47.88280 (±12 m)`. O
celular pede para permitir a localização na primeira vez. Sem permissão ou sem sinal, a faixa diz "sem localização" e
nada trava: a câmera nunca espera o lugar. O que vai escrito tem de ser de agora: a coordenada vale por **1 minuto**,
contado da hora em que o aparelho a achou (ele pode entregar uma guardada, de até 15 segundos). A procura para um minuto
depois que a pessoa sai das telas de foto, e aí a última é esquecida: o caminhão pode ter andado. As fotos do KM e do
comprovante ficam **sem** a faixa, porque a IA lê número nelas.

## 5. Regras que valem nas duas pontas

- **O que impede:** item com `para`; farol e limpador, se for rodar de noite ou na chuva; "outra coisa" e "piorou", se a
  pessoa disser que não dá para usar. O celular calcula para mostrar na hora, e o banco calcula de novo
  (`_cam_problema_criar`, `_cam_situacao`). O teste das três camadas juntas compara os dois a cada passo.
- **"É o mesmo defeito" não solta o caminhão.** No celular, o SIM soma um aviso ao defeito que já existe, e ele continua
  segurando. No escritório, quando o gestor junta dois avisos, o que fica aberto passa a segurar.
- **Defeito que chegou atrasado não para o caminhão hoje.** O celular ficou sem sinal e, quando o aviso chega, o item já
  apareceu bom em outro dia ou o mesmo defeito já foi resolvido (`bom_em`): ele entra na lista para o gestor decidir,
  sem parar nada. Se alguém vir o item ruim de novo, volta a parar. "Outra coisa" não tem com o que comparar e para na
  hora.
- **Quem fez:** o CPF só decide quando é da mesma pessoa que o celular reconheceu ou que o nome diz. Fora isso, vale quem
  o celular reconheceu pelo nome e, sem isso, o nome digitado, com o aviso "CPF não confere" e de quem é aquele CPF. O
  banco nunca recusa por causa do CPF.
- **O dia** é o de Brasília, do momento em que foi feito. O servidor guarda a diferença entre os relógios e corrige
  acima de 2 minutos.
- **Checklist ou vistoria de um dia para o outro** vai como "não terminado", e a pessoa começa outro. Vistoria sem
  TERMINAR leva a hora da última resposta como fim.
- **"Ainda não voltou" não apaga o que foi dito.** O NÃO vai como `na_manutencao`, sem texto nem foto. A pendência é a
  mesma, com o tipo, o texto, a foto e a voz de quem falou por último; só muda quando foi vista. Se o escritório já
  disse que consertou, o NÃO abre outra, do tipo `manutencao` e sem texto. `na_manutencao` é só resposta: para o celular
  e para as telas, a pendência é sempre `falta`, `quebrada` ou `manutencao`.
- **Várias iguais: o RUIM de outra não apaga a manutenção.** O registro leva uma resposta só por ferramenta. Com uma só,
  vale o que foi dito por último. Com mais de uma igual, a que precisa de manutenção é uma e o RUIM de depois pode ser
  de outra: a pendência em que alguém disse `manutencao` continua `manutencao` até fechar, com o que foi dito por
  último. O celular faz a mesma conta enquanto está sem internet (`situacao.js`), para continuar perguntando "Já voltou
  da manutenção?". O registro não diz se a pessoa respondeu SIM ou NÃO antes do RUIM: nos dois casos ela continua como
  manutenção, e a pergunta volta na vistoria seguinte.
- **Fora da lista das ferramentas** só fica quem fez sem estar marcado nela. Enquanto ninguém foi marcado, ninguém está
  fora.
- **Número único:** todo registro e todo arquivo nasce com `crypto.randomUUID()` no celular. Repetir o envio não
  duplica.
- **O servidor quase nunca recusa.** O que ele não entende fica separado para o gestor, com as fotos.

## 6. O registro que viaja

`{ id, tipo, dados }`. Datas em ISO com fuso. Todo registro leva `feito_por: { id, nome, cpf }`: o CPF digitado e o nome
do cadastro. Quem não está na lista vai com `id` nulo e o nome que digitou. Antes de gravar, o banco troca por
`{ id, nome, confere }` (`_cam_identificar`): o CPF digitado não fica em tabela nenhuma. No checklist e na vistoria,
`confere` vira `cpf_confere`: falso quando não bate, nulo quando a pessoa está sem CPF no cadastro.

| tipo        | dados                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `problema`  | `caminhao_id, origem (checklist, avulso, foto_dano), item (chave ou null), modelo_versao, texto, da_para_usar, noite_ou_chuva, feito_em, feito_por, arquivos`                                                                                                                                                                                                                                          |
| `registro`  | `caminhao_id, problema_id, tipo (igual, piorou, de_novo, km), texto, da_para_usar, km, checklist_id, feito_em, feito_por, arquivos`                                                                                                                                                                                                                                                                    |
| `liberacao` | `caminhao_id, problema_id, quem (gestor, substituto), pessoa_id, disse (consertado, nao_defeito), feito_em, feito_por`                                                                                                                                                                                                                                                                                 |
| `checklist` | `caminhao_id, parte (motorista, operador), modelo_versao, terminado, resposta (pode_sair, sem_munck, nao_saia), km, km_motivo, km_confirmada, abastecimento { litros, litros_motivo, encheu, media }, opera_tambem, inicio, fim, sem_internet, feito_por, itens [{ chave, resposta (ok, problema, nao_se_aplica, sem_resposta), texto, trocou, problema_id, da_para_usar, noite_ou_chuva }], arquivos` |
| `vistoria`  | `caminhao_id, de (caminhao, eletricista), inicio, fim, terminado, sem_internet, feito_por, itens [{ ferramenta_id, nome, quantidade, resposta (boa, falta, quebrada, manutencao, na_manutencao, sem_resposta), faltam, texto }], arquivos`                                                                                                                                                             |

`arquivos`: `[{ id, ponto, n, sha256, motivo, tirada_em }]`. `ponto` é a chave do item ou o número da ferramenta (a foto
do toque que respondeu), `km`, `comprovante`, `dano`, `audio`, `audio:<ferramenta>`, ou `item:<chave>` para o que foi
trocado na hora. Sem arquivo, vai o `motivo` e nenhum `sha256`. A foto do toque em RUIM viaja com o `problema`, como a
primeira do ponto `dano`, e não se repete no `checklist`.

## 7. A função `portal-campo`

Só POST, `verify_jwt = false`, `Deno.serve(withCors(...))`, respostas de `_shared/cors.ts`. O segredo do celular vai no
corpo (a lista de cabeçalhos do CORS é fixa). `index.ts` só liga as dependências; a regra fica em `nucleo.ts`, sem Deno
e sem endereço, com teste ao lado.

Todo pedido leva `acao, celular (o segredo), agora_aparelho (ISO), versao`. JSON, menos `arquivo` e `ler_foto`, que são
`multipart/form-data` com os mesmos campos e o arquivo.

| acao       | leva                                 | devolve                                                                                                                 |
| ---------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `entrar`   | `link, nome, cpf, sou_eu, descricao` | `{ pessoa, base }`; recusa 403 `ENTRADA` com `motivo` (nao_existe, desligado, nao_achei, nome, pessoa_inativa, de_novo) |
| `baixar`   |                                      | `{ base }` (o que `cam_baixar` devolve)                                                                                 |
| `enviar`   | `registros` (até 50)                 | `{ registros, avisos, caminhoes, agora, caiu }`                                                                         |
| `situacao` | `caminhao_id`                        | `{ caminhao }`                                                                                                          |
| `arquivo`  | `id`, arquivo                        | `{ ok, caiu }`                                                                                                          |
| `ler_foto` | `tipo` (km, litros), arquivo         | `{ numero, certeza, motivo }`                                                                                           |
| `fotos`    | `ids` de ferramentas (até 50)        | `{ fotos: [{ id, url }] }`, com endereço que vence em 10 minutos                                                        |

- **Entrar:** chama `cam_aparelho_liberar(p_dados)`, com
  `{ link, nome, cpf, sou_eu, resumo, descricao, versao_pagina }`. Motivo `nome`: o CPF é do cadastro e o nome digitado
  é outro; vem junto o primeiro nome, a tela pergunta "Você é...?" e, com o SIM, repete com `sou_eu`. Motivo `de_novo`:
  a página faz outro segredo e tenta de novo. A recusa leva `outra: true` quando o celular ainda vale em outra empresa, e
  a tela oferece ficar nela.
- **Celular:** resumo SHA-256 do segredo, `cam_aparelho_ver`. Não existe: 401 `CELULAR_CAIU` com
  `motivo: "desconhecido"`. Caiu (`cancelado` ou `vencido`): `enviar` e `arquivo` aceitam mesmo assim e respondem com
  `caiu`; nesse caso não devolvem `caminhoes` nem `avisos`. As outras ações respondem 401 `CELULAR_CAIU`. Deu certo:
  `cam_aparelho_contato`.
- **Arquivo:** até 2 MB; tipo pelos primeiros bytes (JPEG, WebM, MP4, Ogg), nunca pelo nome; SHA-256 conferido com o que
  o registro disse. Caminho `<empresa>/<aaaa>/<mm>/<arquivo_id>.<ext>` no balde `campo-arquivos`, com `upsert`, e só
  depois `cam_arquivo_chegou`. Já chegou: responde certo sem gravar. Registro ainda não chegou: 404 `ARQUIVO`, e o
  celular tenta depois. Recusas definitivas (413 `TAMANHO`, 415 `TIPO`, 409 `RESUMO`): o celular desiste daquele
  arquivo.
- **KM e litros:** `cam_leitura_ver` antes de chamar a IA; grava com `cam_leitura_gravar`, uma leitura por foto. Nunca
  diz à IA o número digitado. Limite por celular e cota por empresa e dia; passou, responde sem leitura (não é erro para
  a pessoa). Foto de painel ou de comprovante que chega sem leitura é lida depois da resposta. Detalhes da chamada em
  `_shared/ia.ts`, `_shared/ia-uso.ts` e `_shared/ia-cotas.ts`.
- **Fotos cadastradas:** só as das ferramentas da empresa do celular (`cam_ferramenta_fotos`); o endereço vence em 10
  minutos, e o celular guarda uma cópia pequena.
- **Limites** (`consumirTentativa`): a entrada, por internet e por link (60 erros de CPF ou de nome por hora); envio,
  arquivo, fotos cadastradas e leitura, por celular.
  Limitador fora do ar não impede a pessoa de trabalhar; só a leitura por IA falha fechada.
- Falha de banco, rede ou exceção: 503 `TENTE_DE_NOVO`. O celular nunca apaga nada por causa dela.
- O log da função nunca leva nome, CPF, telefone, segredo nem o corpo do pedido.

## 8. A página

Página própria, sem o resto do SIGO: React, Tailwind com configuração própria, ícones e desenhos próprios em SVG, `jsqr`
carregado só quando a pessoa toca em "LER O CÓDIGO". Meta: até 150 KB comprimidos no primeiro carregamento.

```
apps/web/campo/index.html             entrada (o Vite monta em dist/campo, com base /campo/)
apps/web/campo/public/                ícones e manifest
apps/web/vite.campo.config.js         segunda montagem; gera também o sw.js com a lista de arquivos da versão
apps/web/tailwind.campo.config.js
apps/web/src/campo/nucleo/            regra pura, sem tela e sem rede, com teste ao lado; telas.js diz o que mostrar
apps/web/src/campo/dados/             IndexedDB, envio e estado da página; câmera, foto e áudio
apps/web/src/campo/desenhos/          os desenhos em SVG
apps/web/src/campo/pecas/             botões, teclado, câmera e ícones, usados por todas as telas
apps/web/src/campo/telas/             as telas; Quem.jsx é a entrada de todo dia
apps/web/src/campo/sw.js              guarda a página e envia com a tela fechada, onde o navegador deixa
```

- **Guarda:** IndexedDB `sigo-checklist`, versão 1, um só ponto de abertura. `meta` (link, celular, base, quem, caminhão
  escolhido), `rascunhos`, `fila`, `arquivos` (a lista), `bytes` (as fotos e os áudios) e `referencias` (as fotos
  cadastradas das ferramentas, em 640 px, trocadas só quando o escritório troca). Cada toque é gravado antes de a tela
  mudar. Foto em JPEG, até 500 KB, maior lado 1.600 px (1.024 px nas ferramentas), guardada como `ArrayBuffer`; o JPEG
  não é refeito a cada tentativa, porque isso mudaria o SHA-256. Pede `navigator.storage.persist()`. Celular sem espaço:
  a tela diz "Celular cheio", e a mesma pergunta volta depois.
- **Envio:** um por vez (`navigator.locks`, com reserva). Os registros vão juntos, na ordem em que foram feitos (o
  defeito é gravado antes de o checklist acabar), e depois os arquivos, um a um, os do defeito na frente. Nada sai do
  celular antes da confirmação. Tenta ao abrir, ao voltar o sinal, a cada registro novo, a cada minuto com algo pendente
  e pelo Background Sync, onde existir. Demora entre tentativas cresce até 5 minutos.
- **Versão nova:** o `sw.js` baixa em segundo plano e só troca na tela de início, sem ninguém digitando nem no meio de
  uma pergunta.
- Registro feito por versão antiga da página continua valendo: cada checklist guarda a versão do modelo que a pessoa
  viu.
- `apps/web/public/.htaccess`: em `/campo/`, arquivo que não existe responde 404; `/campo/index.html` e `/campo/sw.js`
  sem cache; `Permissions-Policy` com `microphone=(self)`.

## 9. O escritório

Aba **"Caminhões"** da Segurança do Trabalho; a chave da permissão é "Inspeção de Caminhão". Quatro partes, em
`components/caminhoes/`:

1. **Hoje** (`cam_painel`): uma linha por caminhão, com checklist do motorista, munck, ferramentas do caminhão e de cada
   eletricista, KM, abastecimento e fotos que chegaram; semáforo verde (feito e pode sair), amarelo (falta ou espera) e
   vermelho (parado). Ao lado de quem fez, o selo "CPF não confere", quando for o caso. Abre o checklist
   (`cam_checklist_ver`) ou a vistoria (`cam_vistoria_ver`) inteira, com as fotos e a voz. No checklist, as fotos e a
   voz do defeito achado nele aparecem junto com as dos itens. O gestor acerta os litros lidos errado
   (`cam_abastecimento_acertar`), com o comprovante ao lado.
2. **Irregular: o gestor decide** (`cam_irregular`, `cam_problema_ver`, `cam_decidir`, `cam_registrar_conserto`,
   `cam_envio_decidir`, `cam_ferramenta_resolver`): para decidir, liberado por telefone (confirmar ou "não liberei"), em
   conserto, programadas (amanhã e vencidas em destaque), ferramentas com laudo vencido, quebradas ou para manutenção e
   que faltam (com o botão de enviar, em 9.1), trocado na hora, registros separados e resolvidos nos últimos 7 dias.
   Corretiva pergunta quem conserta; programada oferece 7, 15 e 30 dias; "não é defeito" pede o motivo; o conserto pede
   o que foi feito, peças, quem fez, dia, foto ou nota e se pode voltar a usar. Quem não é gestor nem substituto vê tudo
   e não decide; a tela diz quem decide. Ferramenta quem resolve é quem edita: chegou outra, consertou, apareceu ou não
   precisa.
3. **Cadastro** (`cam_cadastro`, `cam_salvar_ficha`, `cam_salvar_pessoas`, `cam_salvar_gestores`, `cam_ferramentas`,
   `cam_ferramentas_salvar`, `cam_ferramentas_regra`, `cam_ferramentas_do_sigo`, `cam_link_trocar`,
   `cam_cancelar_aparelho`, `cam_marcar_dia`, `cam_ligar`, `cam_testar_aviso`): o que falta para ligar (também caminhão
   sem placa e pessoa sem CPF certo), ficha do caminhão, quem dirige, opera, é da turma, eletricista e encarregado,
   gestor e substituto, as ferramentas (do caminhão, do eletricista ou dos dois, quantas, a foto, a exceção de cada
   caminhão e a regra das fotos), o link da equipe (código, copiar e trocar) com os celulares que já entraram e o botão
   de cancelar um, QR do caminhão para imprimir, dias sem trabalho, ligar e avisos.
4. **Mês** (`cam_relatorio_mes`): por caminhão, com litros e média, e por pessoa.

O link do WhatsApp (`/SegurancaTrabalho?tab=inspecao_caminhao&ver=irregular&empresa=<id>`) abre direto na lista do
gestor, também depois de entrar com a senha, e na empresa certa para quem tem mais de uma.

Os endereços `InspecaoFerramenta`, `InspecaoDetalhes`, `HistoricoInspecoes` e `DashboardInspecoes` levam à aba, com uma
faixa que explica, em todas as empresas. As tabelas antigas não são tocadas. O cadastro de caminhão (novo e editar) e a
"Inspeção de Campo" de obra ficam como estão.

### 9.1 Enviar para manutenção

O que a vistoria e o checklist acharam ruim vai para o fornecedor com número e com uma lista em papel, que ele confere e
assina (`cam_manutencoes`, `cam_manutencao_enviar`, `cam_manutencao_voltou`, `cam_manutencao_cancelar`,
`cam_manutencao_anexar`). Quem edita envia; quem só vê, vê.

- **Três destinos:** laboratório (laudo vencido) e conserto levam ferramentas; oficina leva os defeitos de um caminhão.
  Vai também o que for escrito à mão. A FALTA do celular não vai: é para achar ou comprar.
- **O que a equipe escreveu só escolhe o grupo, nunca tira o botão.** Quem tocou em QUEBROU ou em PRECISA DE MANUTENÇÃO
  está com ela na mão: é conserto, mesmo que o texto diga que um pedaço sumiu. Em OUTRA COISA, a frase que começa dizendo
  que ela não está ali ("não está aqui, está com o João") põe a ferramenta com as que faltam. Ali o botão do caminhão não
  a leva, mas ela continua com o dela, mais claro: a frase pode ter sido mal lida, e a ferramenta quebrada precisa ir.
- **O que saiu no papel não muda:** o envio guarda o nome, o telefone e o CNPJ do fornecedor, e o nome e o caminhão de
  cada linha. Fornecedor novo entra no cadastro; se já estiver lá, pelo CNPJ ou pelo nome, vale o de lá.
- **Cada linha diz de quem é.** Dois eletricistas têm a mesma luva: a folha Chegou e o cartão do envio dizem o nome do
  dono, e a folha, o número de série, para a reprovada não ficar na conta da pessoa errada. O papel e o WhatsApp vão para
  fora e levam só o número.
- **Fora** é a que foi e ainda não voltou. A pendência dela vira `manutencao`, diga o que disser a última vistoria, e
  chega ao celular com `fora`: quantas ainda não voltaram. A mesma ferramenta não vai em dois envios abertos.
- **Voltou:** em uma ou em várias vezes, quantas boas e quantas sem conserto. Todas boas: a pendência fecha como
  `consertou`, com o fornecedor e o número do envio. Alguma sem conserto: continua na lista, assim que chegarem as outras
  iguais, e pode ir de novo. O que foi escrito à mão não tem pendência: fica anotado só no envio. A tela diz onde cada
  uma fica antes de gravar.
- **Quem encerra o envio é o escritório,** em Chegou ou em Cancelar. Com alguma fora, ou com alguma que voltou sem
  conserto, o BOM da vistoria fica gravado e não fecha a pendência: quem só olha não vê o que o laboratório viu. A que
  voltou sem conserto sai da lista pelo Resolver, ou quando vão todas de novo e voltam boas. Com alguma fora, o Resolver
  também não vale: a que voltasse reprovada não estaria mais na lista.
- **A volta anotada não se desfaz, e a folha não deixa anotar sem querer.** O que a pessoa marca vale para o envio que
  ela viu ao abrir. Se ele mudar com a folha aberta, só resta fechar e conferir. Se a internet caiu na resposta e a volta
  já está no banco, a folha diz que gravou; o que o banco recusou, ou o que a pessoa trocou depois, não. Enquanto grava,
  as marcas, os números e o dia ficam parados: o que mudasse ali não iria, e a folha diria que gravou. Zero escrito também
  é resposta: "0 aprovadas" não vira "Voltou tudo certo".
- **Dois toques seguidos são um só.** O segundo não grava, não desmarca, e não vale para o que apareceu debaixo do dedo
  porque a tela mudou: a folha que abriu, o botão que sumiu, a lista que subiu. Ninguém lê e decide em menos de um
  segundo (`criarCalma` e `criarDedo`, em `voltar.js`). Se a pessoa rolou a lista, vale na hora: foi ela que trouxe.
- **O conserto não renova laudo.** O que venceu, e o que o laboratório reprovou, só o laboratório arruma: a ferramenta que
  volta boa do conserto continua na lista por isso, também quando o "venceu" foi dito de novo antes do dia da volta.
- **O que a equipe avisa não some.** O que ela disse depois de a ferramenta sair aparece no envio (`depois` e `boa_em`).
  Cada aviso está arrumado ou não (`_cam_manutencao_avisos`), e a pendência só fecha na volta se não sobrar nenhum por
  arrumar. O envio que voltou todo bom arruma o que foi dito até ela sair: se foram todas, tudo; se foi uma parte, um
  defeito por ferramenta que foi, do último para trás, e nunca a falta. Só o mesmo defeito repetido antes do dia da volta
  não segura, quando foram todas, voltaram de uma vez e ninguém disse que elas não estavam lá. Na dúvida, fica na lista: o
  BOM seguinte ou o Resolver tira.
- **A lista da oficina não decide nada.** Parar, liberar e registrar o conserto continuam em cada defeito, e o envio só
  fecha quando o caminhão volta.
- **Cancelar** pede o motivo e só vale enquanto nada voltou. Envio não se apaga. O laudo novo, a nota ou a lista
  assinada entram também depois de encerrado.

## 10. Avisos

Tudo no banco, pela fila que já existe (`habilitacao_lembrete_fila`), só para empresa com `ativo` e `avisos` ligados:

- **na hora**, quando o caminhão, o munck ou a escada para ou é liberado: gestor, substituto e encarregado;
- **8h02**, em dia de trabalho, para o gestor e o encarregado: uma linha por caminhão, com tudo o que falta nele: o
  checklist que não chegou, o munck, as ferramentas do caminhão e quantos eletricistas não fizeram a vistoria. Caminhão
  parado ou sem uso não é cobrado;
- **17h10**, em dia de trabalho, para o gestor: o que espera decisão, programada de hoje, de amanhã e vencida, caminhão
  que rodou sem liberação, ferramenta que falta, quebrou ou precisa de manutenção, quem fez sem estar na lista, CPF que
  não confere e registro separado. Para o substituto, só a ligação que ele atendeu.

**Teto de mensagens:** do que vem do campo, até 8 por hora de cada caminhão em cada telefone. O que passar disso está na
lista e no aviso do fim da tarde. Mensagem comprida não para no meio: o que não cabe vira "e mais 3 na lista.", e o link
vai sempre.

**Quem saiu da empresa não recebe** (`_cam_vale`): o gestor e o substituto precisam de acesso ativo ao SIGO; os outros,
do cadastro ativo. Quem saiu também some da equipe no celular, e a vaga aparece no que falta.

## 11. Segurança

- Nenhuma tabela `cam_` é lida ou gravada pela API: RLS ligada, sem regra e sem privilégio. O escritório usa funções
  `security definer` com `_cam_exigir` (empresa e permissão); decidir exige ser o gestor ou o substituto cadastrados.
- O celular não escolhe a empresa: ela sai do segredo dele. Quem fez vem em cada registro, com o CPF digitado, e é o
  banco que confere.
- O link da equipe só aparece para quem tem permissão de editar.
- O que veio do campo não muda nem some (`cam_imutavel`).
- Fotos em balde privado; só lê quem é da empresa e tem a permissão da aba.
- A base do celular não leva CPF, endereço nem valor. Leva apelido e placa dos caminhões, nomes da equipe com o
  `confere` de cada um, telefone do gestor e do substituto, os defeitos em aberto, a lista de ferramentas e a KM e os
  litros do último tanque cheio.

## 12. Como se prova

1. **Banco:** `node --test supabase/tests/campo/t0196-*.mjs supabase/tests/campo/t0210-manutencao.mjs` e
   `supabase/tests/campo/t0211-enviar.mjs` (PGlite com as migrações reais).
2. **Função:** `node --test supabase/functions/portal-campo/*.test.ts`.
3. **Página:** Vitest em `src/campo/**/*.test.js`: roteiro das telas, a entrada pelo nome, pelo CPF e pela placa, o que
   impede, montagem dos registros, ordem do envio, volta no mesmo ponto, virada do dia, queda do celular.
4. **Escritório:** Vitest em `src/lib/caminhoes/` e `src/components/caminhoes/`.
5. **As três camadas juntas, sem navegador:** o núcleo da página monta os registros, o núcleo da função recebe, e o
   banco responde.
6. **No navegador, sem produção:** `supabase/tests/campo/servidor.mjs` serve `dist/campo` e o escritório contra o banco
   em memória, com IA e armazenamento de mentira: caminho todo bom, defeito que para, liberação por telefone, conserto,
   abastecimento, vistoria das ferramentas (também a que vai para a manutenção e, no outro dia, ainda não voltou), sem
   internet, celular cancelado, em 360 x 640 e 390 x 844.
7. **No celular de verdade,** antes de ligar para as equipes: o dono testa na empresa de teste, com Android e iPhone, em
   modo avião.

## 13. Para ligar (depois do OK do dono)

Uma ordem só: migração 0196, função `portal-campo` (`--no-verify-jwt`), site. Tudo nasce desligado. Depois, só na
empresa de teste: ficha dos caminhões (com a placa), pessoas (com o CPF certo no cadastro), gestor e substituto,
ferramentas (trazer do SIGO, corrigir as marcas e pôr as fotos), ligar sem avisos, mandar o link à equipe, testar, e
então ligar os avisos.

A ferramenta que precisa de manutenção veio depois: a migração 0210 entra antes do site que a usa. O envio veio em
seguida: a 0211 entra depois da 0210 e antes do site. Sem ela, os botões de enviar não aparecem e o resto funciona.
