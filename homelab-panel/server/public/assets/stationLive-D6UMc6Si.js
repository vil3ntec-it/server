function i(n,o=Date.now()){if((n.liveConnections??0)>0)return!0;const t=e=>!!(e&&o-e<12e4);return t(n.lastActivity)||t(n.liveAt)}export{i as s};
