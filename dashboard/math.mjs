// The same exact arithmetic is embedded in the offline page and imported by tests.
export function arithmetic() {
  const one=10n**18n;
  function parse(text) {
    if (typeof text!=='string'||!/^(0|[1-9]\d{0,18})(\.\d{1,18})?$/.test(text)) throw Error('Enter a non-negative number with up to 18 decimal places.');
    const [a,b='']=text.split('.');
    return BigInt(a)*one+BigInt(b.padEnd(18,'0'));
  }
  function format(n) {
    if (n<0n) return '−'+format(-n);
    return String(n/one)+('.'+String(n%one).padStart(18,'0')).replace(/0+$/,'').replace(/\.$/,'');
  }
  function plan({escrow,gross,other,reserve,retained='0',free=''}) {
    const e=parse(escrow),g=parse(gross),o=parse(other),r=parse(reserve),keep=parse(retained);
    if(e<one/2n) throw Error('This Chat model assumes at least 0.50 test FLOP in escrow.');
    if(g>e) throw Error('Gross spend cannot exceed escrow for this single channel.');
    const need=e+o+r, net=g*85n/100n;
    return {peak:format(need),net:format(net),short:format(need-one),fits:need<one,
      available:free===''?null:parse(free)>=need+keep,requiredFree:format(need+keep),
      refill:threshold(format(net)),approved:false};
  }
  function threshold(value) {
    const delta=parse(value)-parse('0.425');
    return delta<0n?'Below threshold':delta===0n?'At threshold':'Above threshold';
  }
  function refill(net,final,independent,attributed,policy) {
    if (!policy) return 'Policy needs review';
    if (!net) return 'No payment entered';
    const test=threshold(net);
    if (!final || !independent || !attributed) return 'Evidence incomplete';
    return test==='Below threshold'?test:'Spend test met · admission unverified';
  }
  function voucher(before,after,matched) {
    if(!before||!after) return 'Unknown · both balances needed';
    const change=parse(after)-parse(before);
    if(change<0n) return 'Balance decreased · reconcile other activity';
    if(!matched) return 'Balance change '+format(change)+' · attribution unverified';
    return change===0n?'No increase observed':'Reported change +'+format(change)+' · user evidence only';
  }
  return {parse,format,plan,threshold,refill,voucher};
}
