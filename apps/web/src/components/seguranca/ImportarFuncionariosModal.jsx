import React, { useState } from "react";
import { sigo } from "@/api/sigoClient";
import * as XLSX from "xlsx";
import { Upload, Download, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { CAMPOS_DE_LISTA, motivoDaFalha } from "@/lib/funcionario-listas";
import { COLUNAS, lerArquivoDeFuncionarios } from "@/lib/funcionario-planilha";

function baixarPlanilhaModelo() {
  const wb = XLSX.utils.book_new();

  // Cabeçalhos
  const cabecalhos = COLUNAS.map((c) => c.label);

  // Linha de exemplo
  const exemplo = [
    "João da Silva", // nome_completo
    "123.456.789-00", // cpf
    "2024-01-15", // data_admissao
    "Eletricista", // funcao_nome
    "2025-01-15", // aso_vencimento
    "joao@email.com", // email
    "(31) 99999-0000", // telefone
    "REG001", // numero_registro
    "1.234.567", // rg
    "2010-03-20", // rg_data_expedicao
    "MG", // rg_uf
    "123.45678.90-0", // pis
    "1990-05-10", // data_nascimento
    "Belo Horizonte - MG", // naturalidade
    "Maria da Silva", // nome_mae
    "José da Silva", // nome_pai
    "1234567890", // titulo_eleitor
    "148", // titulo_eleitor_zona
    "0292", // titulo_eleitor_secao
    "", // reservista
    "Casado", // estado_civil
    "Parda", // raca_cor
    "Ensino Médio Completo", // grau_instrucao
    "30000-000", // cep
    "Rua das Flores", // endereco
    "100", // numero
    "Apto 1", // complemento
    "Centro", // bairro
    "Belo Horizonte", // cidade
    "MG", // estado
    "237", // banco_codigo
    "Conta Corrente", // banco_tipo_conta
    "1234", // banco_agencia
    "12345-6", // banco_conta
    "", // observacoes
  ];

  const dados = [cabecalhos, exemplo];
  const ws = XLSX.utils.aoa_to_sheet(dados);

  // Largura das colunas
  ws["!cols"] = COLUNAS.map(() => ({ wch: 30 }));

  XLSX.utils.book_append_sheet(wb, ws, "Funcionários");

  // Aba com as opções aceitas nos campos de lista (o banco só grava o texto exato delas)
  const maiorLista = Math.max(...CAMPOS_DE_LISTA.map(([, , , opcoes]) => opcoes.length));
  const opcoes = [
    CAMPOS_DE_LISTA.map(([, rotulo]) => rotulo),
    ...Array.from({ length: maiorLista }, (_, i) =>
      CAMPOS_DE_LISTA.map(([, , , lista]) => lista[i] ?? "")
    ),
  ];
  const wsOpcoes = XLSX.utils.aoa_to_sheet(opcoes);
  wsOpcoes["!cols"] = CAMPOS_DE_LISTA.map(() => ({ wch: 30 }));
  XLSX.utils.book_append_sheet(wb, wsOpcoes, "Opções");
  XLSX.writeFile(wb, "modelo_importacao_funcionarios.xlsx");
}

export default function ImportarFuncionariosModal({
  open,
  onOpenChange,
  empresaAtiva,
  funcoes = [],
  onSuccess,
}) {
  const [arquivo, setArquivo] = useState(null);
  const [preview, setPreview] = useState([]);
  const [erros, setErros] = useState([]);
  const [importando, setImportando] = useState(false);
  const [resultado, setResultado] = useState(null);

  const limpar = () => {
    setArquivo(null);
    setPreview([]);
    setErros([]);
    setResultado(null);
  };

  const handleArquivo = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setArquivo(file);
    setResultado(null);
    setErros([]);

    const reader = new FileReader();
    reader.onload = (evt) => {
      const lida = lerArquivoDeFuncionarios(evt.target.result);
      setErros(lida.erros);
      setPreview(lida.linhas);
    };
    reader.readAsArrayBuffer(file);
    e.target.value = "";
  };

  const handleImportar = async () => {
    if (preview.length === 0) return;
    if (erros.length > 0) {
      toast.error("Corrija os erros antes de importar");
      return;
    }

    setImportando(true);
    let importados = 0;
    const falhas = [];

    for (const row of preview) {
      // Ignorar linha se faltam obrigatórios
      if (!row.nome_completo || !row.cpf) {
        falhas.push({
          linha: row.linha,
          nome: row.nome_completo,
          motivo: "Nome e CPF são obrigatórios",
        });
        continue;
      }

      // Resolver funcao_id se veio funcao_nome
      let funcao_id = "";
      if (row.funcao_nome && funcoes.length > 0) {
        const fMatch = funcoes.find(
          (f) => f.nome?.toLowerCase().trim() === row.funcao_nome.toLowerCase().trim()
        );
        if (fMatch) funcao_id = fMatch.id;
      }

      const { linha, funcao_nome, ...campos } = row;

      const dados = {
        empresa_id: empresaAtiva.id,
        ativo: true,
        dependentes: "[]",
        documentos_pessoais: "[]",
        documentos_rh_estruturados: JSON.stringify([
          {
            nome: "ASO - Atestado de Saúde Ocupacional *",
            anexado: false,
            url: "",
            data_upload: "",
            anexos: [],
          },
          { nome: "Exames Médicos", anexado: false, url: "", data_upload: "", anexos: [] },
          { nome: "Registro de Empregado", anexado: false, url: "", data_upload: "", anexos: [] },
        ]),
        documentos_demissionais: JSON.stringify([
          { nome: "Aviso Prévio", anexado: false, url: "", data_upload: "", anexos: [] },
          {
            nome: "Comprovante de Acordo Judicial",
            anexado: false,
            url: "",
            data_upload: "",
            anexos: [],
          },
          {
            nome: "Declaração de Empregado Desligado do Contrato",
            anexado: false,
            url: "",
            data_upload: "",
            anexos: [],
          },
          {
            nome: "Declaração de Pedido de Demissão",
            anexado: false,
            url: "",
            data_upload: "",
            anexos: [],
          },
          {
            nome: "Demonstrativo do Trabalhador de Recolhimento FGTS Rescisório",
            anexado: false,
            url: "",
            data_upload: "",
            anexos: [],
          },
          { nome: "Exame Demissional", anexado: false, url: "", data_upload: "", anexos: [] },
          {
            nome: "GRRF - Guia de Recolhimento Rescisório do FGTS e Comprovante de Pagamento",
            anexado: false,
            url: "",
            data_upload: "",
            anexos: [],
          },
          {
            nome: "PPP - Perfil Profissiográfico Previdenciário",
            anexado: false,
            url: "",
            data_upload: "",
            anexos: [],
          },
          {
            nome: "TRCT - Termo de Rescisão de Contrato de Trabalho",
            anexado: false,
            url: "",
            data_upload: "",
            anexos: [],
          },
        ]),
        documentos_obrigatorios: JSON.stringify([
          { nome: "Cópia do CPF *", anexado: false, url: "", data_upload: "" },
          { nome: "Cópia do PIS *", anexado: false, url: "", data_upload: "" },
          { nome: "Cópia da Cédula de Identidade *", anexado: false, url: "", data_upload: "" },
          { nome: "Cópia do Título de Eleitor *", anexado: false, url: "", data_upload: "" },
          { nome: "1 Foto 3x4 recente para crachá", anexado: false, url: "", data_upload: "" },
          {
            nome: "Cópia da Certidão de Casamento ou Declaração de Convívio Marital",
            anexado: false,
            url: "",
            data_upload: "",
          },
          {
            nome: "Cópia da Certidão de Nascimento dos filhos",
            anexado: false,
            url: "",
            data_upload: "",
          },
          {
            nome: "Cópia da Caderneta de vacinação dos filhos menores de 7 anos",
            anexado: false,
            url: "",
            data_upload: "",
          },
          {
            nome: "Cópia da declaração de frequência escolar menores de 14 anos",
            anexado: false,
            url: "",
            data_upload: "",
          },
          {
            nome: "Cópia do Certificado de Reservista (Masculino)",
            anexado: false,
            url: "",
            data_upload: "",
          },
          {
            nome: "Cópia do Comprovante de Residência atualizado *",
            anexado: false,
            url: "",
            data_upload: "",
          },
          {
            nome: "Certidão de Antecedentes Criminais *",
            anexado: false,
            url: "",
            data_upload: "",
          },
          {
            nome: "Cópia do cartão da conta para portabilidade",
            anexado: false,
            url: "",
            data_upload: "",
          },
          { nome: "Cópia da Carteira de Trabalho *", anexado: false, url: "", data_upload: "" },
        ]),
        treinamentos_anexos: "[]",
        ferramentais_anexos: "[]",
        epis_anexos: "[]",
        documentos_rh_anexos: "[]",
        autorizacao_formal_anexos: "[]",
        direito_recusa_anexos: "[]",
        ordem_servicos_anexos: "[]",
        ...campos,
        ...(funcao_id ? { funcao_id, funcao_nome } : funcao_nome ? { funcao_nome } : {}),
      };

      try {
        await sigo.entities.Funcionario.create(dados);
        importados++;
      } catch (e) {
        console.error("Erro ao importar linha", linha, e);
        falhas.push({ linha, nome: row.nome_completo, motivo: motivoDaFalha(e) });
      }
    }

    setImportando(false);
    if (importados > 0) {
      toast.success(`${importados} funcionário(s) importado(s) com sucesso`);
      onSuccess?.(); // atualiza a lista da tela; quem fecha a janela é ela mesma, logo abaixo
    }
    if (falhas.length === 0) {
      limpar();
      onOpenChange(false);
      return;
    }
    // Alguma linha foi recusada: a janela fica aberta para mostrar o motivo de cada uma
    setResultado({ importados, falhas });
    toast.error(
      `${falhas.length} linha(s) com falha. Veja o motivo de cada uma na janela de importação.`
    );
  };

  const handleFechar = () => {
    limpar();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleFechar}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Importar Funcionários</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Baixar modelo */}
          <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-blue-800">1. Baixe a planilha modelo</p>
              <p className="text-xs text-blue-600 mt-0.5">
                Preencha os dados e faça o upload abaixo. Células em branco serão ignoradas. Estado
                civil, raça/cor, grau de instrução e tipo de conta: use as opções da aba "Opções".
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={baixarPlanilhaModelo}
              className="border-blue-400 text-blue-700 hover:bg-blue-100 gap-2 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Baixar Modelo
            </Button>
          </div>

          {/* Upload */}
          <div>
            <p className="text-sm font-medium text-slate-700 mb-2">
              2. Envie a planilha preenchida
            </p>
            <label className="flex items-center justify-center w-full h-24 border-2 border-dashed border-slate-300 rounded-lg cursor-pointer hover:border-amber-400 hover:bg-amber-50 transition-colors">
              <div className="text-center">
                <Upload className="w-6 h-6 text-slate-400 mx-auto mb-1" />
                <p className="text-sm text-slate-500">
                  {arquivo ? arquivo.name : "Clique para selecionar .xlsx ou .xls"}
                </p>
              </div>
              <input type="file" className="hidden" accept=".xlsx,.xls" onChange={handleArquivo} />
            </label>
          </div>

          {/* Erros */}
          {erros.length > 0 && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
              <p className="text-sm font-medium text-red-700 flex items-center gap-1 mb-2">
                <AlertCircle className="w-4 h-4" /> {erros.length} erro(s) encontrado(s)
              </p>
              <ul className="space-y-0.5">
                {erros.map((e, i) => (
                  <li key={i} className="text-xs text-red-600">
                    • {e}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Preview */}
          {preview.length > 0 && erros.length === 0 && !resultado && (
            <div className="border rounded-lg overflow-hidden">
              <div className="p-3 bg-slate-50 border-b flex items-center justify-between">
                <p className="text-sm font-medium text-slate-700">
                  {preview.length} funcionário(s) encontrado(s)
                </p>
              </div>
              <div className="max-h-60 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Nome</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">CPF</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Função</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Admissão</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.map((row, i) => (
                      <tr key={i} className="border-t hover:bg-slate-50">
                        <td className="px-3 py-2">{row.nome_completo || "-"}</td>
                        <td className="px-3 py-2">{row.cpf || "-"}</td>
                        <td className="px-3 py-2">{row.funcao_nome || "-"}</td>
                        <td className="px-3 py-2">{row.data_admissao || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Resultado */}
          {resultado && (
            <div className="p-4 bg-green-50 border border-green-200 rounded-lg flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-green-600 flex-shrink-0" />
              <div>
                <p className="text-sm font-medium text-green-800">Importação concluída</p>
                <p className="text-xs text-green-700 mt-0.5">
                  {resultado.importados} importado(s) com sucesso
                  {resultado.falhas.length > 0 && ` · ${resultado.falhas.length} com falha`}
                </p>
              </div>
            </div>
          )}

          {resultado?.falhas.length > 0 && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
              <p className="text-sm font-medium text-red-700 flex items-center gap-1 mb-2">
                <AlertCircle className="w-4 h-4" /> Linhas não importadas
              </p>
              {resultado.importados > 0 && (
                <p className="text-xs text-red-700 mb-2">
                  As outras linhas já foram importadas. Para não cadastrar ninguém em dobro, corrija
                  e envie uma planilha só com as linhas abaixo.
                </p>
              )}
              <ul className="space-y-0.5">
                {resultado.falhas.map((f) => (
                  <li key={f.linha} className="text-xs text-red-600">
                    • Linha {f.linha}
                    {f.nome ? ` (${f.nome})` : ""}: {f.motivo}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleFechar}>
            Fechar
          </Button>
          {preview.length > 0 && erros.length === 0 && !resultado && (
            <Button
              onClick={handleImportar}
              disabled={importando}
              className="bg-amber-500 hover:bg-amber-600 gap-2"
            >
              {importando ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Importando...
                </>
              ) : (
                `Importar ${preview.length} funcionário(s)`
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
