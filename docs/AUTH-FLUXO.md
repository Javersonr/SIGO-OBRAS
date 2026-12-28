# Fluxo de Autenticação — SIGO Obras

**Decisão de produto (2026-05-26):** SIGO Obras **NÃO usa reset de senha por email**. Substituído por fluxo de **senha provisória + troca no primeiro acesso**.

## Por que não usar reset por email

| Aspecto                | Reset por email                             | Senha provisória + admin     |
| ---------------------- | ------------------------------------------- | ---------------------------- |
| Dependência de SMTP    | Sim (Resend, SES, etc.)                     | **Não**                      |
| Risco de phishing      | Médio (links públicos)                      | **Baixo**                    |
| Tokens expiráveis      | Sim, complexo                               | **Não tem**                  |
| Custo operacional      | Provider de email                           | **R$ 0**                     |
| Escalabilidade         | Alta                                        | Boa até ~100 usuários        |
| Tempo de implementação | Médio (template + Edge Function + provider) | **Baixo** (só campo boolean) |

Pra **13 empresas atuais**, a abordagem com senha provisória é mais simples, mais segura e zero custo.

## Fluxo padrão

### Cadastro de usuário (admin)

```mermaid
sequenceDiagram
    Admin->>+Tela Usuários: Novo Usuário (nome, e-mail, perfil, senha)
    Tela Usuários->>+Edge Function gerenciar-usuario: { acao: "criar", ... }
    Edge Function gerenciar-usuario->>Edge Function gerenciar-usuario: quem chama administra a empresa? o e-mail já é de alguém?
    Edge Function gerenciar-usuario->>DB: usuario_custom (senha_provisoria = true) e usuario_empresa
    Edge Function gerenciar-usuario-->>-Tela Usuários: ✓ Cadastrado
    Tela Usuários-->>-Admin: ✓ Já pode entrar
    Admin->>Usuário: Entrega a senha por WhatsApp/papel/presencial
```

- A tela é a mesma em Configurações → Usuários e na Administração SaaS (`UsuariosTab.jsx`). Quem pode: Admin, Admin
  Holding e super admin.
- **Um e-mail é de uma pessoa só**: a conta e a senha são do e-mail, não do cadastro na empresa. Cadastrar outra pessoa
  com um e-mail em uso é recusado.
- **A senha digitada no cadastro vale sempre**, também quando a conta já existe: aproveitar a antiga abriria a empresa a
  quem a conhece. A exceção é a conta de super admin, que já entra em todas.
- **O e-mail de quem saiu** pode passar para outra pessoa, depois de o administrador confirmar: a senha antiga deixa de
  valer, e o que era dado ao e-mail (assinar com o certificado A1, decidir como gestor dos caminhões) não vai junto. Papel
  novo que dependa do e-mail tem de sair também ali, no `criar` de `nucleo.ts`. A troca só acontece 1 hora depois da
  retirada do acesso: o token antigo vive até lá, e a guarda do banco (0182) confere se o e-mail tem cadastro ativo, não se
  a sessão ainda existe. A mesma pessoa (nome e sobrenome iguais aos do cadastro e aos da conta) volta na hora, para o
  cadastro que já tinha.
- **Quem já entra em outra empresa** só é ligado a esta por um super admin ou por quem administra todas as empresas da
  pessoa. A senha digitada e o telefone, que passa a ser obrigatório, valem em todas elas: a tela avisa antes de gravar.
- **O telefone é uma credencial**: o `recuperar-senha` manda o código para ele. Quem pode trocar é quem pode redefinir a
  senha (`motivoSemControle`, em `redefinir-senha-admin/regras.ts`), e o novo vale em todas as empresas da pessoa. Antes
  de tornar alguém super admin, confira o telefone nos cadastros dessa pessoa.
- **Uma alteração por vez em cada e-mail** (`_shared/trava-email.ts`): quem define senha ou telefone confere em quais
  empresas a pessoa entra e grava com a trava na mão, e o `recuperar-senha` só emite o código com ela. Função nova que
  mude a senha de outra pessoa precisa dela; a que muda a própria grava só se a senha ou o código ainda forem os que
  conferiu (`alterar-senha`, `redefinir-senha-codigo`).
- **Redefinir a senha** (`redefinir-senha-admin`) só alcança quem entra hoje numa empresa de quem redefine. Quem saiu de
  todas ganha senha nova no cadastro.
- O navegador não grava em `usuario_empresa` (0115): cadastrar, alterar e remover passam pela função. As regras estão em
  `supabase/functions/gerenciar-usuario/regras.ts`.

### Primeiro login

```mermaid
sequenceDiagram
    Usuário->>+Frontend: email + senha provisória
    Frontend->>+Edge Function login-custom: { email, senha }
    Edge Function->>+DB: SELECT * FROM usuario_custom WHERE email = ?
    DB-->>-Edge Function: { senha_hash, senha_provisoria: true, ... }
    Edge Function->>Edge Function: bcrypt.compare(senha, senha_hash) ✓
    Edge Function-->>-Frontend: JWT com claim must_change_password=true
    Frontend->>Frontend: detecta must_change_password
    Frontend->>+Usuário: Mostra tela "Defina sua nova senha"
    Usuário->>+Frontend: nova_senha + confirmar
    Frontend->>+Edge Function alterar-senha: { senha_atual, nova_senha }
    Edge Function->>DB: UPDATE senha_hash = bcrypt(nova), senha_provisoria = false
    Edge Function-->>-Frontend: novo JWT sem must_change_password
    Frontend-->>-Usuário: Redireciona pro dashboard
```

### Próximos logins

Fluxo normal: email + senha → JWT → dashboard. Sem prompt de troca de senha.

### "Esqueceu sua senha?"

```mermaid
sequenceDiagram
    Usuário->>EsqueciSenha.jsx: e-mail
    EsqueciSenha.jsx->>Edge Function recuperar-senha: { email }
    Edge Function recuperar-senha->>Usuário: código de 6 dígitos no WhatsApp do cadastro (vale 10 minutos)
    Usuário->>EsqueciSenha.jsx: código + senha nova
    EsqueciSenha.jsx->>Edge Function redefinir-senha-codigo: { email, codigo, nova_senha }
    Edge Function redefinir-senha-codigo-->>Usuário: ✓ Entra com a senha nova
```

Sem o WhatsApp no cadastro, o administrador define uma senha: Usuários → lápis → Redefinir senha. Ela é sempre provisória,
e a pessoa troca no primeiro acesso.

## Modelagem no banco

### Coluna `senha_provisoria` (boolean default true)

Adicionada em:

- `usuario_custom` (admin, staff)
- `cliente_portal_usuario` (cliente externo do portal)
- `fornecedor_acesso` (login do portal do fornecedor)

```sql
senha_provisoria boolean not null default true;
```

Valor:

- `true` — usuário criado por admin, deve trocar no próximo login
- `false` — usuário já trocou a senha pelo menos 1 vez

### Colunas LEGADO (não usadas no fluxo atual)

Mantidas em `usuario_custom` apenas para compatibilidade com dados migrados da plataforma anterior:

- `reset_token` — sempre NULL em registros novos
- `reset_token_expira` — sempre NULL em registros novos

Podem ser removidas em uma migration futura quando confirmarmos que zero registros legacy usam.

## Edge Function `login-custom`

```typescript
// supabase/functions/login-custom/index.ts (rascunho)

import { createClient } from "@supabase/supabase-js";
import bcrypt from "bcrypt";

Deno.serve(async (req) => {
  const { email, senha } = await req.json();

  const supabase = createClient(/* service role */);
  const { data: usuario } = await supabase
    .from("usuario_custom")
    .select("*")
    .eq("email", email.toLowerCase())
    .eq("ativo", true)
    .maybeSingle();

  if (!usuario) return new Response("Email ou senha inválidos", { status: 401 });

  const ok = await bcrypt.compare(senha, usuario.senha_hash);
  if (!ok) return new Response("Email ou senha inválidos", { status: 401 });

  // Resolve empresa_id ativo (multi-empresa via UsuarioEmpresa)
  const { data: vinculos } = await supabase
    .from("usuario_empresa")
    .select("empresa_id, perfil, is_owner")
    .eq("usuario_email", email)
    .eq("ativo", true);

  // Gera JWT customizado via Supabase Auth admin API
  const { data: session } = await supabase.auth.admin.createUser({
    email,
    email_confirm: true,
    app_metadata: {
      empresa_id: vinculos[0]?.empresa_id,
      perfil: vinculos[0]?.perfil,
      is_super_admin: usuario.is_super_admin,
      must_change_password: usuario.senha_provisoria, // ← FLAG-CHAVE
    },
  });

  return Response.json({ session });
});
```

(Implementação completa numa fase posterior do roadmap.)

## Frontend

### Componente `MudarSenhaProvisoria.jsx`

```jsx
// Renderizado em apps/web/src/components/auth/MudarSenhaProvisoria.jsx

export function MudarSenhaProvisoria() {
  const { user, refreshSession } = useAuth();
  const [novaSenha, setNovaSenha] = useState("");
  const [confirmar, setConfirmar] = useState("");

  async function handleSubmit() {
    if (novaSenha !== confirmar) return toast.error("Senhas não conferem");
    if (novaSenha.length < 8) return toast.error("Mínimo 8 caracteres");

    await sigo.functions.invoke("alterar-senha", { nova_senha: novaSenha });
    await refreshSession();
    toast.success("Senha alterada!");
    // useAuth detecta must_change_password=false → libera o dashboard
  }
  // ...
}
```

### Guarda de rota

```jsx
// apps/web/src/components/ProtectedRoute.jsx

export function ProtectedRoute({ children }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" />;
  if (user.must_change_password) return <MudarSenhaProvisoria />;
  return children;
}
```

## Functions legadas descartadas

Não precisam ser portadas para Edge Functions Supabase:

| Function legada                     | Status        |
| ----------------------------------- | ------------- |
| `solicitarResetSenha`               | ❌ DESCARTADO |
| `redefinirSenha` (via token email)  | ❌ DESCARTADO |
| `validarTokenReset`                 | ❌ DESCARTADO |
| `enviarResetSenhaAdmin`             | ❌ DESCARTADO |
| `enviarTokenRecuperacaoEmail`       | ❌ DESCARTADO |
| `enviarTokenRecuperacaoEmailCustom` | ❌ DESCARTADO |

## Functions que ficam (e ganham mais sentido)

| Function              | Pra que serve                                                                   |
| --------------------- | ------------------------------------------------------------------------------- |
| `loginCustom`         | Login normal — adicionar check `senha_provisoria → must_change_password` no JWT |
| `gerenciarUsuario`    | Admin lista, cadastra (com senha provisória), altera e remove usuários          |
| `alterarSenha`        | Usuário muda própria senha (no primeiro acesso ou depois)                       |
| `redefinirSenhaAdmin` | Admin reseta senha de outro pra nova provisória                                 |

## Política de senha

Recomendações pro frontend validar antes de enviar pra Edge Function:

- **Mínimo:** 8 caracteres
- **Recomendado:** 12 caracteres
- **Composição:** maiúscula + minúscula + número (forçada por validação)
- **Bloquear:** sequências óbvias (12345678, qwerty), nome do usuário, email
- **Nunca exibir:** senhas no UI (sempre `type="password"`)

## Segurança operacional

- A senha provisória é digitada pelo administrador e passa pela política única (`_shared/politica-senha.ts`), que recusa fraquezas como "123456"; quem recebe troca no primeiro acesso
- Gerador (só quando o `redefinir-senha-admin` é chamado sem senha): 12 caracteres, alfanumérico, com pelo menos 1 número e 1 letra maiúscula
- Logs: registrar em `audit_log` toda criação de usuário e redefinição de senha (admin email + alvo + timestamp)
- Nunca logar a senha em texto puro (nem em audit, nem em console.log)

## Implementação no roadmap

| Fase                                     | O que                                                  |
| ---------------------------------------- | ------------------------------------------------------ |
| ✅ Schema                                | Migration 0016 (coluna `senha_provisoria`) — **feita** |
| ⏳ Edge Function `login-custom`          | Próxima                                                |
| ⏳ Edge Function `alterar-senha`         | Próxima                                                |
| ⏳ Edge Function `redefinir-senha-admin` | Próxima                                                |
| ⏳ Frontend `MudarSenhaProvisoria.jsx`   | Após Edge Functions                                    |
| ⏳ Frontend `ProtectedRoute` ajustado    | Após Edge Functions                                    |
