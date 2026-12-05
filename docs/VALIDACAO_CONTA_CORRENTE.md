# Validação — Conta Corrente e conciliação de Créditos

## Banco ativo: verificações sem gravar dados

- A conta usa as tabelas existentes. O extrato consulta a carteira e os pedidos da sessão autenticada, sem aceitar um ID de titular e sem devolver campos de comprovante, notas internas ou dados de gateway.
- As tabelas de pedidos, saldo e movimentações não têm regras de escrita direta para o Divulgador. As operações desta tela chamam funções de servidor; a fila e a baixa exigem a permissão financeira existente, inclusive ao acessar a URL diretamente.
- Criar pedido não insere lançamento no saldo. A baixa bloqueia o pedido na transação e, se ele já foi pago, retorna sem inserir novamente pagamento, Crédito ou Bônus. O vencimento do Bônus é fixado em 30 dias pelo gatilho existente, a partir do mesmo instante da conciliação.
- O cálculo conferido em consulta de leitura dá R$ 12,35 de Bônus para R$ 123,45 e R$ 12,34 para R$ 123,44. No Lovable Cloud, não havia pacotes cadastrados nem pedidos pendentes ou pagos. O número de suporte já está configurado; não foram encontradas instruções de pagamento manual cadastradas. Não foram criados pedidos, conciliados pagamentos nem modificados registros existentes.

## Roteiro de ponta a ponta — somente em homologação

1. Use um pacote ativo de teste e duas contas de Divulgador. Na primeira, abra **Operação → Conta Corrente**, anote os saldos e selecione o pacote em **Comprar Créditos**. Confirme **Criar pedido**. O código deve aparecer nos pedidos pendentes e no extrato, com saldo anterior e final iguais e sem alterar os cartões de saldo. O link de WhatsApp abre apenas o suporte.
2. Entre com a segunda conta. O pedido, os lotes e o extrato da primeira não devem aparecer. Nessas duas contas, a URL `/financeiro/conciliacao-creditos` também não deve listar pedidos nem oferecer a baixa sem a permissão financeira já existente.
3. Em uma sessão autorizada, abra **Operação → Conciliação de Créditos**, localize o pedido pela referência e, depois de verificar o recebimento integral no canal manual de pagamento, escolha **Revisar baixa → Confirmar baixa**. Não use mensagens do WhatsApp como confirmação.
4. Atualize a Conta Corrente da primeira conta. O pedido não deve mais aparecer como pendente. Para um pacote de R$ 123,45, os saldos devem aumentar em R$ 123,45 de Créditos e R$ 12,35 de Bônus, com duas entradas separadas e a mesma referência. Confira o vencimento 30 dias após a baixa, exibido no fuso do dispositivo.
5. Para simular uma confirmação repetida, abra a revisão do mesmo pedido em duas sessões financeiras antes da baixa e confirme em cada uma. Só deve haver um pagamento, um lançamento de compra e um lançamento de bônus para o pedido. Na segunda confirmação, a tela deve informar que o pedido já havia sido conciliado.
6. Se houver dados de homologação com débitos por destaque, estornos ou Bônus vencidos, confira que o extrato os classifica separadamente, mostra o saldo anterior e final e traz a referência quando disponível. Quando não há saldo histórico gravado, a tela informa que ele é reconstruído com os lançamentos disponíveis.

## Testes de interface

Execute `bun run test src/pages/promotor/ContaCorrente.test.tsx src/components/__tests__/SidebarMenu.test.tsx`. Os testes usam respostas simuladas para verificar o pedido sem saldo novo, a apresentação de compras, bônus, débitos, estornos e vencimentos, a paginação do extrato e o acesso à conciliação. Eles não gravam no Lovable Cloud nem substituem o roteiro com duas contas.

**Pendente na validação:** executar os testes automatizados, conferir a tela no preview após a sincronização e rodar o roteiro em homologação. No banco ativo, **Comprar Créditos** fica sem opções até que haja um pacote ativo. Antes de operar compras reais, o Financeiro também precisa definir como o comprador recebe as instruções de pagamento manual, fora do checkout. Nenhum pacote, pedido ou pagamento de teste foi criado na base ativa.
