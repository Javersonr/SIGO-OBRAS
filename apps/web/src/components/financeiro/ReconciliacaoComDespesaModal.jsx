import React, { useState, useEffect, useRef } from "react";
import { sigo, refDoStorage } from "@/api/sigoClient";
import { safeParseJSON } from "@/lib/json-utils";
import { isStatusPago } from "@/lib/financeiro-utils";
import {
  acrescentarAnexoPronto,
  refDoUpload,
  nomeDoArquivo,
  extensaoDoArquivo,
  ehImagem,
  ehPdf,
} from "@/lib/anexo-ref";
import { classificacaoDosDados, contaDoPreLancamento } from "@/lib/pre-lancamento-classificacao";
import DespesaModal from "./DespesaModal";

/** Mime do comprovante pela extensão da ref; sem extensão, costuma ser foto. */
function tipoDoComprovante(ref) {
  const ext = extensaoDoArquivo(ref);
  if (ehPdf(ref)) return "application/pdf";
  if (!ext) return "image/jpeg";
  if (ehImagem(ref)) return `image/${ext === "jpg" ? "jpeg" : ext}`;
  return "";
}

export default function ReconciliacaoComDespesaModal({
  open,
  onOpenChange,
  preLancamento,
  onReconciliado,
}) {
  const [contas, setContas] = useState([]);
  const [categorias, setCategorias] = useState([]);
  const [fornecedores, setFornecedores] = useState([]);
  const [projetos, setProjetos] = useState([]);
  const [oportunidades, setOportunidades] = useState([]);
  const [empresaAtiva, setEmpresaAtiva] = useState(null);
  const [anexos, setAnexos] = useState([]);
  const [form, setForm] = useState({});
  const [carregando, setCarregando] = useState(true);
  // Despesa já criada por um salvar que falhou depois (anexo ou vínculo): o próximo "Salvar"
  // continua nela. Antes a tela dizia "Nada foi gravado" e salvar de novo duplicava a despesa.
  // `anexos`: url → id do que este formulário gravou (null = já estava na despesa).
  const criadaRef = useRef({ preLancamentoId: null, id: null, anexos: new Map() });

  // Dados extraídos do pré-lançamento
  const dados = React.useMemo(
    () => safeParseJSON(preLancamento?.dados_extraidos, {}),
    [preLancamento]
  );

  useEffect(() => {
    if (open && preLancamento?.empresa_id) {
      carregarDados();
    }
  }, [open, preLancamento]);

  const carregarDados = async () => {
    setCarregando(true);
    try {
      const [empresa, contsData, catsData, fornsData, projsData, optsData] = await Promise.all([
        sigo.entities.Empresa.filter({ id: preLancamento.empresa_id }),
        sigo.entities.ContaFinanceira.filter({ empresa_id: preLancamento.empresa_id, ativo: true }),
        sigo.entities.CategoriaFinanceira.filter({
          empresa_id: preLancamento.empresa_id,
          ativo: true,
        }),
        sigo.entities.Fornecedor.filter({ empresa_id: preLancamento.empresa_id, ativo: true }),
        sigo.entities.Projeto.filter({ empresa_id: preLancamento.empresa_id }),
        sigo.entities.Oportunidade.filter({ empresa_id: preLancamento.empresa_id }),
      ]);

      setEmpresaAtiva(empresa[0] || { id: preLancamento.empresa_id });
      setContas(contsData);
      setCategorias(catsData);
      setFornecedores(fornsData);
      setProjetos(projsData);
      setOportunidades(optsData);

      // Tentar encontrar fornecedor pelo nome/CNPJ
      let fornecedorId = "";
      let fornecedorNome = dados.fornecedor || "";
      if (dados.cnpj) {
        const cnpjLimpo = dados.cnpj.replace(/\D/g, "");
        const fornExistente = fornsData.find((f) => f.cnpj?.replace(/\D/g, "") === cnpjLimpo);
        if (fornExistente) {
          fornecedorId = fornExistente.id;
          fornecedorNome = fornExistente.nome_razao;
        }
      }

      // Conta pré-selecionada do pré-lançamento
      const contaId = contaDoPreLancamento(preLancamento, contsData);

      // Pré-preencher form com dados do pré-lançamento
      setForm({
        conta_id: contaId,
        ...classificacaoDosDados(dados, catsData),
        projeto_id: preLancamento.projeto_id || "",
        oportunidade_id: "",
        fornecedor_id: fornecedorId,
        fornecedor_nome: fornecedorNome,
        valor: dados.valor ? String(dados.valor) : "",
        data_competencia: new Date().toLocaleDateString("en-CA"),
        data_vencimento: new Date().toLocaleDateString("en-CA"),
        data_pagamento: "",
        descricao:
          dados.descricao || (dados.fornecedor ? `Compra - ${dados.fornecedor}` : "Pré-lançamento"),
        status: "em_aberto",
        forma_pagamento: "",
      });

      // Anexar o comprovante automaticamente. URL assinada antiga do nosso
      // Storage vira ref "bucket/path" (é o que vai para o TransacaoAnexo).
      if (preLancamento.comprovante_url) {
        const ref = refDoStorage(preLancamento.comprovante_url) || preLancamento.comprovante_url;
        setAnexos([
          {
            nome: nomeDoArquivo(ref, "Comprovante"),
            url: ref,
            tipo: tipoDoComprovante(ref),
          },
        ]);
      } else {
        setAnexos([]);
      }
    } catch (err) {
      console.error("Erro ao carregar dados:", err);
    } finally {
      setCarregando(false);
    }
  };

  const handleAnexoUpload = async (e) => {
    const files = Array.from(e.target.files);
    const novosAnexos = [];
    for (const file of files) {
      // grava a REFERÊNCIA "bucket/path": a file_url assinada expira em 1h
      const ref = refDoUpload(await sigo.integrations.Core.UploadFile({ file }));
      if (!ref) {
        alert(`Falha no envio de ${file.name}`);
        continue;
      }
      novosAnexos.push({ nome: file.name, url: ref, tipo: file.type });
    }
    setAnexos((prev) => [...prev, ...novosAnexos]);
  };

  const handleRemoverAnexo = (index) => {
    setAnexos((prev) => prev.filter((_, i) => i !== index));
  };

  // anexo que já subiu no "Ler documento" (ref "bucket/path"): entra sem novo upload
  const adicionarAnexoPronto = (anexo) => {
    setAnexos((prev) => acrescentarAnexoPronto(prev, anexo));
  };

  const handleSave = async () => {
    if (!form.valor || !form.data_vencimento || !form.conta_id || !form.descricao) {
      alert(
        "Por favor, preencha todos os campos obrigatórios (Descrição, Valor, Data Vencimento, Conta)."
      );
      return;
    }

    const conta = contas.find((c) => c.id === form.conta_id);
    const categoria = categorias.find((c) => c.id === form.categoria_id);
    const projeto = projetos.find((p) => p.id === form.projeto_id);
    const fornecedor = fornecedores.find((f) => f.id === form.fornecedor_id);

    if (criadaRef.current.preLancamentoId !== preLancamento.id) {
      criadaRef.current = { preLancamentoId: preLancamento.id, id: null, anexos: new Map() };
    }
    const criada = criadaRef.current;

    const campos = {
      empresa_id: preLancamento.empresa_id,
      tipo: "Despesa",
      conta_id: form.conta_id,
      conta_nome: conta?.nome,
      categoria_id: form.categoria_id || null,
      categoria_nome: categoria?.nome || null,
      projeto_id: form.projeto_id || null,
      projeto_nome: projeto?.nome || preLancamento.projeto_nome || null,
      fornecedor_id: form.fornecedor_id || null,
      fornecedor_nome: form.fornecedor_nome || fornecedor?.nome_razao || null,
      centro_custo_id: form.centro_custo_id || null,
      centro_custo_nome: form.centro_custo_nome || null,
      valor: parseFloat(form.valor) || 0,
      data_vencimento: form.data_vencimento,
      data_pagamento: form.data_pagamento || null,
      data: form.data_competencia || new Date().toLocaleDateString("en-CA"),
      descricao: form.descricao,
      status: form.status,
      forma_pagamento: form.forma_pagamento || null,
      pre_lancamento_id: preLancamento.id,
    };

    // Janela fechada e reaberta depois da falha: a despesa já está no banco, ligada a este
    // pré-lançamento. Reaproveita em vez de criar outra.
    if (!criada.id) {
      const [existente] = await sigo.entities.TransacaoFinanceira.filter({
        empresa_id: preLancamento.empresa_id,
        pre_lancamento_id: preLancamento.id,
      });
      if (existente) {
        const gravados = await sigo.entities.TransacaoAnexo.filter({
          empresa_id: preLancamento.empresa_id,
          transacao_id: existente.id,
        });
        gravados.forEach((a) => criada.anexos.set(a.url, null));
        criada.id = existente.id;
        criada.paga = isStatusPago(existente.status);
      }
    }

    // Criar a despesa (ou atualizar a que o salvar anterior já criou)
    if (criada.id) {
      const { status, data_pagamento, ...semBaixa } = campos;
      await sigo.entities.TransacaoFinanceira.update(
        criada.id,
        // paga nesse meio tempo: conciliar não pode estornar o pagamento
        criada.paga ? semBaixa : { ...semBaixa, status, data_pagamento }
      );
    } else {
      criada.id = (await sigo.entities.TransacaoFinanceira.create(campos)).id;
    }

    try {
      // Salvar anexos
      for (const anexo of anexos) {
        if (criada.anexos.has(anexo.url)) continue;
        const gravado = await sigo.entities.TransacaoAnexo.create({
          empresa_id: preLancamento.empresa_id,
          transacao_id: criada.id,
          nome: anexo.nome,
          url: anexo.url,
          tipo: anexo.tipo || "comprovante",
        });
        criada.anexos.set(anexo.url, gravado.id);
      }
      // gravado na tentativa anterior e retirado da lista depois
      for (const [url, id] of [...criada.anexos]) {
        if (!id || anexos.some((a) => a.url === url)) continue;
        await sigo.entities.TransacaoAnexo.delete(id);
        criada.anexos.delete(url);
      }

      // Atualizar pré-lançamento como Conciliado e linkar à transação
      await sigo.entities.PreLancamento.update(preLancamento.id, {
        status: "Conciliado",
        transacao_id: criada.id,
      });

      // Marcar a despesa como aguardando aprovação do pré-lançamento
      // A despesa só aparecerá na lista quando o pré-lançamento for aprovado (pre_lancamento_aprovado=true)
      await sigo.entities.TransacaoFinanceira.update(criada.id, {
        pre_lancamento_id: preLancamento.id,
        pre_lancamento_aprovado: false,
      });
    } catch (err) {
      console.error("[Reconciliacao] despesa criada, mas a conciliação não terminou:", err);
      alert(
        "A despesa foi criada, mas a conciliação não terminou.\n\nErro: " +
          (err?.message || err) +
          '\n\nClique em "Salvar Despesa" de novo para concluir: ela não será duplicada.'
      );
      return;
    }

    onOpenChange(false);
    onReconciliado();
  };

  if (!open) return null;
  if (carregando) return null;

  return (
    <DespesaModal
      showModal={open}
      setShowModal={onOpenChange}
      selectedItem={null}
      form={form}
      setForm={setForm}
      contas={contas}
      categorias={categorias}
      fornecedores={fornecedores}
      projetos={projetos}
      oportunidades={oportunidades}
      tipoDespesa="servico"
      setTipoDespesa={() => {}}
      numeroParcelas={1}
      handleNumeroParcelasChange={() => {}}
      parcelas={[]}
      setParcelas={() => {}}
      anexos={anexos}
      handleAnexoUpload={handleAnexoUpload}
      handleRemoverAnexo={handleRemoverAnexo}
      adicionarAnexoPronto={adicionarAnexoPronto}
      // parcelas e tipo de despesa acima são vazios e o salvar não grava itens nem chave:
      // a leitura não liga parcelamento nem abre "Associar materiais"
      salvaDadosDoDocumento={false}
      handleSave={handleSave}
      empresaAtiva={empresaAtiva}
      onReload={() => {}}
      onEmitirRecibo={() => {}}
      onDuplicar={() => {}}
      onDesfazerConciliacao={() => {}}
      podeEditar={true}
    />
  );
}
