// Only served by the local test server; no private data or network destination supplied by user.
self.onmessage=async()=>{
  try{await fetch('http://localhost:3197/forbidden-probe');postMessage('unexpected');}
  catch{postMessage('blocked');}
};
