import { FUNCOES_EAD } from "@/lib/ead-permissoes";

// ESTRUTURA CANÔNICA DE PERMISSÕES
// ATENÇÃO: Este é o ÚNICO local onde a estrutura deve ser definida
// Qualquer alteração aqui deve ser mantida consistente em toda aplicação
export const ESTRUTURA_PERMISSOES = {
  Oportunidades: {
    abas: {
      Lista: { funcoes: ["visualizar", "criar", "editar", "excluir", "exportar", "aprovar"] },
      Orçamento: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Cronograma: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Arquivos: { funcoes: ["visualizar", "criar", "deletar"] },
      Anotações: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Chat: { funcoes: ["visualizar", "enviar"] },
    },
  },
  Projetos: {
    abas: {
      Lista: { funcoes: ["visualizar", "criar", "editar", "excluir", "exportar", "aprovar"] },
      Orçamento: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Cronograma: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Financeiro: { funcoes: ["visualizar", "criar", "editar"] },
      "Diário de Obra": { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Arquivos: { funcoes: ["visualizar", "criar", "deletar"] },
      Anotações: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Chat: { funcoes: ["visualizar", "enviar"] },
    },
  },
  Compras: {
    abas: {
      Solicitações: { funcoes: ["visualizar", "criar", "editar", "deletar", "aprovar"] },
      Cotações: { funcoes: ["visualizar", "criar", "editar"] },
      Pedidos: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Fornecedores: { funcoes: ["visualizar", "criar", "editar"] },
    },
  },
  Estoque: {
    abas: {
      Materiais: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Movimento: { funcoes: ["visualizar", "criar", "editar"] },
      Almoxarifados: { funcoes: ["visualizar", "criar", "editar"] },
      Retiradas: { funcoes: ["visualizar", "criar", "editar"] },
    },
  },
  Financeiro: {
    abas: {
      Resumo: { funcoes: ["visualizar"] },
      Receitas: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Despesas: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Recorrentes: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      "Pré-Lançamentos": {
        funcoes: [
          "visualizar",
          "criar",
          "editar",
          "deletar",
          "ver_todos",
          "ver_proprios",
          "aprovar",
          "pagar",
        ],
      },
      Relatórios: { funcoes: ["visualizar", "exportar"] },
      Transferências: { funcoes: ["visualizar", "criar", "editar"] },
      "Contas e Extratos": { funcoes: ["visualizar", "editar"] },
    },
  },
  Contabilidade: {
    abas: {
      "Plano de Contas": { funcoes: ["visualizar", "criar", "editar"] },
      Lançamentos: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Relatórios: { funcoes: ["visualizar", "exportar"] },
    },
  },
  "Ferramental e EPI": {
    abas: {
      Ferramental: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Inspeção: { funcoes: ["visualizar", "criar", "editar"] },
    },
  },
  "Segurança do Trabalho": {
    abas: {
      Funcionários: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      // T33: a aba do Portal de Treinamento (EAD); as funções são as de lib/ead-permissoes.js
      "Treinamentos EAD": { funcoes: [...FUNCOES_EAD] },
      "Dados Pessoais": { funcoes: ["visualizar", "editar"] },
      Documentação: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      "Dados Bancários": { funcoes: ["visualizar", "editar"] },
      RH: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      TST: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      "Inspeção de Campo": { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      "Inspeção de Caminhão": { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      "Documentação da Empresa": { funcoes: ["visualizar", "criar", "editar", "deletar"] },
    },
  },
  Relatórios: {
    abas: {
      Oportunidades: { funcoes: ["visualizar", "exportar"] },
      Projetos: { funcoes: ["visualizar", "exportar"] },
      Compras: { funcoes: ["visualizar", "exportar"] },
      Estoque: { funcoes: ["visualizar", "exportar"] },
    },
  },
  Configurações: {
    abas: {
      Empresa: { funcoes: ["visualizar", "editar"] },
      Usuários: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Permissões: { funcoes: ["visualizar", "editar"] },
      Clientes: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Fornecedores: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Materiais: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      "Mão de Obra": { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Ferramentas: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
      Categorias: { funcoes: ["visualizar", "criar", "editar", "deletar"] },
    },
  },
};
