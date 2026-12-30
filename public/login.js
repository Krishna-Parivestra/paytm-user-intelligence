const form=document.getElementById('loginForm');
const button=document.getElementById('submitBtn');
const errorBox=document.getElementById('errorBox');
form.addEventListener('submit',async event=>{
  event.preventDefault();errorBox.style.display='none';button.disabled=true;button.textContent='Signing in…';
  try{
    const response=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({email:document.getElementById('email').value.trim(),password:document.getElementById('password').value})});
    const result=await response.json();
    if(!response.ok) throw new Error(result.message||'Sign in failed.');
    location.replace('/dashboard');
  }catch(error){errorBox.textContent=error.message;errorBox.style.display='block';button.disabled=false;button.textContent='Sign in securely';}
});
