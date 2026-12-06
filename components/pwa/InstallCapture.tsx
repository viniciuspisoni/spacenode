// O Chrome/Edge dispara `beforeinstallprompt` assim que decide que o site é
// instalável — o que pode acontecer ANTES do React hidratar. O evento não se
// repete: quem não estava ouvindo perde a chance de abrir o diálogo de
// instalação, e o botão "Instalar SpaceNode" nunca apareceria.
//
// Por isso a captura é um script inline no <head>, como o anti-flash de tema:
// guarda o evento em window e avisa a UI por um evento próprio.
export const INSTALLABLE_EVENT = 'spn:installable'
export const INSTALLED_EVENT = 'spn:installed'

const SCRIPT = `(function(){
try{
window.__spnInstall=null;
window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__spnInstall=e;window.dispatchEvent(new Event('${INSTALLABLE_EVENT}'))});
window.addEventListener('appinstalled',function(){window.__spnInstall=null;window.dispatchEvent(new Event('${INSTALLED_EVENT}'))});
}catch(e){}
})()`

export default function InstallCapture() {
  return <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />
}
