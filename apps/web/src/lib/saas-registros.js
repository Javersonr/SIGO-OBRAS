/** O que a tela Administração SaaS grava (pages/SaasAdmin.jsx). */
import { vazioENulo } from "./campos-vazios";

/** Campos do formulário da empresa, em branco para uma nova. Todos existem na tabela `empresa`. */
export const camposDaEmpresa = (empresa) => ({
  nome: empresa?.nome || "",
  razao_social: empresa?.razao_social || "",
  cnpj: empresa?.cnpj || "",
  email: empresa?.email || "",
  telefone: empresa?.telefone || "",
});

/** O formulário só pede empresa e plano: as datas vão em branco. */
export const registroDaAssinatura = (form, empresa, plano) =>
  vazioENulo({
    ...form,
    empresa_nome: empresa?.nome || "",
    plano_nome: plano?.nome || "",
    valor_mensal: plano?.valor_mensal || 0,
  });

/** A tela só lista as empresas ativas: no boleto de uma inativa, vale o nome que ele já tem (o banco o exige). */
export const registroDoBoleto = (form, empresa, boleto) =>
  vazioENulo({
    ...form,
    empresa_nome: empresa?.nome || boleto?.empresa_nome,
    status: boleto?.status || "Emitido",
  });

const PREFERENCIA = ["Ativa", "Trial", "Suspensa", "Cancelada"];

/** Assinatura a que o pagamento da empresa pertence: a em vigor, se houver mais de uma. */
export const assinaturaDaEmpresa = (assinaturas, empresaId) =>
  assinaturas
    .filter((a) => a.empresa_id === empresaId)
    .sort((a, b) => PREFERENCIA.indexOf(a.status) - PREFERENCIA.indexOf(b.status))[0];

/** O banco exige a assinatura e o vencimento em `pagamento`. */
export const registroDoPagamento = (form, empresa, assinatura) =>
  vazioENulo({ ...form, empresa_nome: empresa?.nome || "", assinatura_id: assinatura.id });
